(() => {
'use strict';
/* =====================================================================
   RIANYA Store Admin · v2 (reports & analytics)
   ===================================================================== */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- Indian formatting ---------- */
const inr = (n, d = 0) => (n < 0 ? '−' : '') + '₹' + Math.abs(Number(n || 0)).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
const inr2 = n => inr(n, 2);
const compact = n => { const a = Math.abs(n || 0), s = n < 0 ? '−' : ''; if (a >= 1e7) return s + '₹' + (a / 1e7).toFixed(a >= 1e8 ? 0 : 1) + 'Cr'; if (a >= 1e5) return s + '₹' + (a / 1e5).toFixed(a >= 1e6 ? 0 : 1) + 'L'; if (a >= 1e3) return s + '₹' + (a / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'K'; return s + '₹' + Math.round(a); };
const int = n => Number(n || 0).toLocaleString('en-IN');
const pct = n => (n == null ? '—' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 1 }) + '%');
const FMT = { inr: v => inr(v), inr2, int, num: v => (v == null ? '—' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 1 })), pct, x: v => (v == null ? '—' : v.toFixed(1) + '×'), text: v => esc(v == null ? '—' : v) };
const when = s => { if (!s) return ''; const d = new Date(s.replace(' ', 'T') + 'Z'); return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); };
const dayLabel = (k, bucket) => { if (bucket === 'month') { const [y, m] = k.split('-'); return new Date(Date.UTC(+y, +m - 1, 1)).toLocaleString('en-IN', { month: 'short', year: '2-digit' }); } const d = new Date(k + 'T00:00:00Z'); return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }); };

const ST = { pending_payment: 'Awaiting payment', payment_failed: 'Payment failed', confirmed: 'New · to pack', packed: 'Packed', shipped: 'Shipped', out_for_delivery: 'Out for delivery', delivered: 'Delivered', cancelled: 'Cancelled', returned: 'Returned', rto: 'RTO (came back)' };
const PAY = { upi: 'UPI', card: 'Card', nb: 'Net banking', cod: 'COD' };

/* ---------- metric definitions (hover) ---------- */
const DEF = {
  total: 'Total sales: what customers paid for orders that were not cancelled, returned or RTO — including shipping, COD fee and GST.',
  net: 'Net sales: product sales after discounts and after returns/RTO/cancellations. Excludes shipping and COD fees.',
  gross: 'Gross sales: product price × quantity, before any discount or return.',
  orders: 'Orders placed in the period (excluding unpaid and failed online payments).',
  aov: 'Average order value: (gross sales − discounts) ÷ orders.',
  returning: 'Returning customer rate: share of customers in this period who had ordered before (or ordered more than once).',
  conv: 'Conversion rate: website visits that placed an order ÷ all website visits.',
  cod: 'COD share: Cash on Delivery orders ÷ all orders.',
  rto: 'RTO rate: parcels that came back to us (Return To Origin) ÷ parcels shipped. Mostly refused COD parcels.',
  units: 'Units sold: number of items (a set counts as one item).',
  discounts: 'Discounts: code discounts + the 5% prepaid discount.',
  reversals: 'Returns, RTO & cancellations: product value of orders that did not end in a sale.',
  gst: 'GST is already inside your prices. This is the GST portion of Total sales.',
  cover: 'Days left: stock in hand ÷ average units sold per day (last 30 days).',
  sell: 'Sell-through: units sold in 30 days ÷ (units sold + units in stock).'
};
const D = (k, label) => `<span class="def" data-def="${k}">${label}</span>`;

/* ---------- api ---------- */
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 2800); }
async function api(path, opt = {}) {
  const res = await fetch('/api/admin' + path, { method: opt.method || 'GET', headers: opt.body ? { 'Content-Type': 'application/json' } : {}, body: opt.body ? JSON.stringify(opt.body) : undefined, credentials: 'same-origin' });
  if (res.status === 401 && path !== '/login') { showLogin(); throw new Error('login'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

/* ---------- date range state ---------- */
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const addD = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
function fyStart(t) { const y = +t.slice(0, 4), m = +t.slice(5, 7); return (m >= 4 ? y : y - 1) + '-04-01'; }
const PRESETS = [
  ['today', 'Today', t => [t, t]], ['yesterday', 'Yesterday', t => [addD(t, -1), addD(t, -1)]],
  ['7', 'Last 7 days', t => [addD(t, -6), t]], ['30', 'Last 30 days', t => [addD(t, -29), t]], ['90', 'Last 90 days', t => [addD(t, -89), t]], ['365', 'Last 365 days', t => [addD(t, -364), t]],
  ['month', 'This month', t => [t.slice(0, 8) + '01', t]], ['lmonth', 'Last month', t => { const f = addD(t.slice(0, 8) + '01', -1); return [f.slice(0, 8) + '01', f]; }],
  ['fy', 'This financial year', t => [fyStart(t), t]], ['lfy', 'Last financial year', t => { const s = fyStart(t); return [addD(s, -365).slice(0, 4) + '-04-01', addD(s, -1)]; }],
  ['diwali26', 'Diwali 2026 (1–10 Nov)', () => ['2026-11-01', '2026-11-10']], ['winter26', 'Winter Glow Sale (Dec 2026)', () => ['2026-12-01', '2026-12-31']]
];
const CMP = [['prev', 'Previous period'], ['year', 'Same period last year'], ['none', 'No comparison']];
let R = (() => { try { return JSON.parse(localStorage.getItem('ry_range')) || null; } catch (e) { return null; } })() || { p: '30', cmp: 'prev' };
function resolve() { if (R.p !== 'custom') { const P = PRESETS.find(x => x[0] === R.p) || PRESETS[3]; [R.from, R.to] = P[2](istToday()); } return R; }
function saveR() { try { localStorage.setItem('ry_range', JSON.stringify(R)); } catch (e) {} }
const rq = () => { resolve(); return `from=${R.from}&to=${R.to}&cmp=${R.cmp}`; };
const rangeLabel = () => { resolve(); const P = PRESETS.find(x => x[0] === R.p); const f = d => new Date(d + 'T00:00:00Z').toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); return P ? P[1] : (R.from === R.to ? f(R.from) : f(R.from) + ' – ' + f(R.to)); };
function filterBar(extra = '') {
  return `<div class="fbar noprint"><button class="pill" data-act="range">📅 <b>${esc(rangeLabel())}</b> ▾</button>
    <button class="pill" data-act="cmp">⇄ ${esc((CMP.find(c => c[0] === R.cmp) || CMP[0])[1])} ▾</button>${extra}
    <span class="fresh">Updated ${new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</span></div>`;
}
function openRange(btn) {
  closePop();
  resolve();
  const p = document.createElement('div'); p.className = 'pop'; p.id = 'pop';
  p.innerHTML = `<div class="pl">${PRESETS.map(x => `<button data-pre="${x[0]}" class="${R.p === x[0] ? 'on' : ''}">${x[1]}</button>`).join('')}</div>
    <div class="pc"><b>Custom range</b><div class="row"><label>From<input type="date" id="rF" value="${R.from}" max="${istToday()}"></label><label>To<input type="date" id="rT" value="${R.to}" max="${istToday()}"></label></div>
    <div class="acts"><button class="btn sm" data-act="rapply">Apply</button><button class="btn ghost sm" data-act="rclose">Cancel</button></div>
    <p class="muted xs">Tip: “This financial year” (April–March) matches your GST and income-tax year.</p></div>`;
  placePop(p, btn);
}
function openCmp(btn) {
  closePop();
  const p = document.createElement('div'); p.className = 'pop'; p.id = 'pop'; p.style.gridTemplateColumns = '1fr'; p.style.minWidth = '240px';
  p.innerHTML = `<div class="pl">${CMP.map(c => `<button data-cmp="${c[0]}" class="${R.cmp === c[0] ? 'on' : ''}">${c[1]}</button>`).join('')}</div>`;
  placePop(p, btn);
}
function placePop(p, btn) { document.body.appendChild(p); const r = btn.getBoundingClientRect(); p.style.left = Math.min(r.left, innerWidth - p.offsetWidth - 8) + 'px'; p.style.top = (r.bottom + scrollY + 6) + 'px'; }
function closePop() { const p = $('#pop'); if (p) p.remove(); }

/* ---------- small chart kit (SVG) ---------- */
function delta(cur, prev, invert) {
  if (prev == null || R.cmp === 'none') return '';
  if (!prev) return cur ? '<span class="dl flat">new</span>' : '';
  const d = (cur - prev) / Math.abs(prev) * 100;
  if (Math.abs(d) < 0.05) return '<span class="dl flat">0%</span>';
  const good = invert ? d < 0 : d > 0;
  return `<span class="dl ${good ? 'up' : 'down'}">${d > 0 ? '↑' : '↓'} ${Math.abs(d).toFixed(Math.abs(d) < 10 ? 1 : 0)}%</span>`;
}
function spark(vals, color) {
  if (!vals || vals.length < 2) return '';
  const max = Math.max(...vals, 1), min = Math.min(...vals, 0), w = 86, h = 24;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1) * w).toFixed(1)},${(h - 2 - (v - min) / (max - min || 1) * (h - 4)).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${color || '#C9976B'}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
function kpi(label, value, cur, prev, sparkVals, opt = {}) {
  return `<div class="card kpi ${opt.alert ? 'alert' : ''}"><span class="l">${label}</span><span class="v">${value}</span><div class="s">${delta(cur, prev, opt.invert) || '<span></span>'}${spark(sparkVals, opt.color)}</div></div>`;
}
const niceMax = v => { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; };
let CHARTS = {};
function lineChart(id, cur, prev, opt) {
  CHARTS[id] = { cur, prev, opt };
  const W = 640, H = 230, L = 52, B = 26, T = 10, Rr = 8;
  const all = cur.map(p => p.v).concat(prev ? prev.map(p => p.v) : []);
  const max = niceMax(Math.max(...all, 0));
  const x = i => L + (cur.length > 1 ? i / (cur.length - 1) : .5) * (W - L - Rr);
  const y = v => T + (1 - v / max) * (H - T - B);
  const path = arr => arr.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const ticks = [0, .25, .5, .75, 1].map(f => f * max);
  const every = Math.max(1, Math.ceil(cur.length / 7));
  const area = cur.length ? `${path(cur)}L${x(cur.length - 1)},${y(0)}L${x(0)},${y(0)}Z` : '';
  return `<div class="chart" id="${id}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opt.label || 'chart')}">
    ${ticks.map(t => `<line class="grid" x1="${L}" x2="${W - Rr}" y1="${y(t)}" y2="${y(t)}"/><text class="ax" x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${opt.money ? compact(t) : int(Math.round(t))}</text>`).join('')}
    ${cur.map((p, i) => i % every === 0 || i === cur.length - 1 ? `<text class="ax" x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(p.label)}</text>` : '').join('')}
    <path d="${area}" fill="url(#gArea)" opacity=".5"/>
    <defs><linearGradient id="gArea" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#C9976B" stop-opacity=".35"/><stop offset="1" stop-color="#C9976B" stop-opacity="0"/></linearGradient></defs>
    ${prev ? `<path d="${path(prev.slice(0, cur.length))}" fill="none" stroke="#B8B2A3" stroke-width="1.6" stroke-dasharray="5 4"/>` : ''}
    <path d="${path(cur)}" fill="none" stroke="#26362A" stroke-width="2.2" stroke-linejoin="round"/>
    <line class="hl" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="#A8693F" stroke-width="1" opacity="0"/>
    <rect x="${L}" y="${T}" width="${W - L - Rr}" height="${H - T - B}" fill="transparent" data-chart="${id}"/>
  </svg><div class="ctip" hidden></div>
  <div class="legend"><span><i style="background:#26362A"></i>${esc(opt.curLabel || 'This period')}</span>${prev ? `<span><i style="background:#B8B2A3"></i>${esc(opt.prevLabel || 'Comparison')}</span>` : ''}</div></div>`;
}
function chartHover(e) {
  const r = e.target.closest('[data-chart]'); if (!r) return;
  const id = r.dataset.chart, c = CHARTS[id], box = document.getElementById(id); if (!c || !box) return;
  const svg = box.querySelector('svg'), b = svg.getBoundingClientRect();
  const W = 640, L = 52, Rr = 8, n = c.cur.length;
  const fx = (e.clientX - b.left) / b.width * W;
  const i = Math.max(0, Math.min(n - 1, Math.round((fx - L) / (W - L - Rr) * (n - 1))));
  const px = L + (n > 1 ? i / (n - 1) : .5) * (W - L - Rr);
  const hl = svg.querySelector('.hl'); hl.setAttribute('x1', px); hl.setAttribute('x2', px); hl.setAttribute('opacity', '1');
  const t = box.querySelector('.ctip'); const f = c.opt.money ? (v => inr(v)) : int;
  const p = c.prev && c.prev[i];
  t.innerHTML = `<b>${esc(c.cur[i].label)}</b> · ${f(c.cur[i].v)}${p ? `<br><span style="opacity:.75">${esc(p.label)} · ${f(p.v)}</span>` : ''}`;
  t.hidden = false; t.style.left = (px / W * b.width) + 'px'; t.style.top = '20px';
}
function hbars(rows, label, value, fmt) {
  if (!rows.length) return '<p class="empty">No data for this date range</p>';
  const max = Math.max(...rows.map(value), 1);
  return `<div class="hbars">${rows.map(r => `<div class="hbar"><span class="t" title="${esc(label(r))}">${esc(label(r))}</span><span class="b"><i style="width:${Math.max(2, value(r) / max * 100)}%"></i></span><span class="n">${fmt(value(r), r)}</span></div>`).join('')}</div>`;
}
const PAL = ['#26362A', '#C9976B', '#7A9A82', '#D9C3A5', '#A8693F', '#4C6652', '#E7D9C4'];
function donut(items, centre) {
  const tot = items.reduce((s, x) => s + x.v, 0);
  if (!tot) return '<p class="empty">No data for this date range</p>';
  let a = -Math.PI / 2; const R0 = 52, cx = 65, cy = 65;
  const arcs = items.map((it, i) => { const f = it.v / tot, a2 = a + f * Math.PI * 2; const large = f > .5 ? 1 : 0;
    const p = f >= .9999 ? `<circle cx="${cx}" cy="${cy}" r="${R0}" fill="none" stroke="${PAL[i % 7]}" stroke-width="18"/>` : `<path d="M${cx + R0 * Math.cos(a)},${cy + R0 * Math.sin(a)} A${R0},${R0} 0 ${large} 1 ${cx + R0 * Math.cos(a2)},${cy + R0 * Math.sin(a2)}" fill="none" stroke="${PAL[i % 7]}" stroke-width="18"/>`; a = a2; return p; });
  return `<div class="donut"><svg viewBox="0 0 130 130">${arcs.join('')}<text x="65" y="62" text-anchor="middle" style="font:500 20px 'Cormorant Garamond',serif;fill:#1C2820">${esc(centre.v)}</text><text x="65" y="80" text-anchor="middle" style="font:11px Jost;fill:#6B6F60">${esc(centre.l)}</text></svg>
    <ul>${items.map((it, i) => `<li><i class="dot" style="background:${PAL[i % 7]}"></i>${esc(it.l)}<span>${esc(it.f)} · ${Math.round(it.v / tot * 100)}%</span></li>`).join('')}</ul></div>`;
}
function table(cols, rows, opt = {}) {
  if (!rows.length) return '<p class="empty">No data for this date range</p>';
  return `<div class="tblwrap"><table class="tbl"><thead><tr>${cols.map(c => `<th class="${['text'].includes(c.type || 'text') ? '' : 'num'}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>
    ${opt.sum ? `<tr class="sum">${cols.map((c, i) => `<td class="${c.type && c.type !== 'text' ? 'num' : ''}">${i === 0 ? 'Total' : (opt.sum[c.key] != null ? FMT[c.type || 'text'](opt.sum[c.key]) : '')}</td>`).join('')}</tr>` : ''}
    ${rows.map(r => `<tr>${cols.map(c => `<td class="${c.type && c.type !== 'text' ? 'num' : ''}">${FMT[c.type || 'text'](r[c.key])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
const sumBy = (rows, keys) => Object.fromEntries(keys.map(k => [k, rows.reduce((s, r) => s + (Number(r[k]) || 0), 0)]));

/* ---------- routing ---------- */
let tab = 'home', sub = '';
let ROLE = 'owner';
const MKT_TABS = ['live', 'abandoned', 'customers', 'accounts', 'meta', 'reviews'];
function applyRole() {
  const owner = ROLE === 'owner';
  $$('#nav a').forEach(a => {
    const t = a.dataset.tab;
    if (t === 'team') { a.hidden = !owner; return; }
    a.hidden = owner ? false : !MKT_TABS.includes(t);
  });
}
function showLogin() { $('#app').hidden = true; $('#login').hidden = false; }
function showApp() { $('#login').hidden = true; $('#app').hidden = false; applyRole(); route(); }
function route() {
  const h = (location.hash || '#/home').slice(2).split('/');
  tab = VIEWS[h[0]] ? h[0] : 'home'; sub = decodeURIComponent(h[1] || '');
  if (ROLE !== 'owner' && !MKT_TABS.includes(tab)) { if (location.hash !== '#/live') { location.hash = '#/live'; return; } tab = 'live'; }
  if (tab !== 'live') clearInterval(window.__liveTimer);
  $$('#nav a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  closeMenu(); closePop(); CHARTS = {};
  $('#main').innerHTML = '<p class="muted">Loading…</p>';
  VIEWS[tab]().catch(err => { if (err.message !== 'login') $('#main').innerHTML = `<p class="err">${esc(err.message)}</p>`; });
  window.scrollTo(0, 0);
}
const rerender = () => VIEWS[tab]().catch(err => toast(err.message));
function openMenu() { $('#side').classList.add('open'); $('#scrim').classList.add('open'); }
function closeMenu() { $('#side').classList.remove('open'); $('#scrim').classList.remove('open'); }

async function badges() {
  const [c, h] = await Promise.all([api('/orders-counts'), api('/reports/home')]);
  const ship = (c.confirmed || 0); $('#nbShip').hidden = !ship; $('#nbShip').textContent = ship;
  $('#nbMsg').hidden = !h.unread; $('#nbMsg').textContent = h.unread;
  { const n = $('#nbRv'); if (n) { n.hidden = !h.reviewsPending; n.textContent = h.reviewsPending; } }
  $('#nbLow').hidden = !h.low.length; $('#nbLow').textContent = h.low.length;
  return { counts: c, home: h };
}

/* =====================================================================
   VIEWS
   ===================================================================== */
const VIEWS = {
  /* ---------------- LIVE TRACKING ---------------- */
  async live() {
    clearInterval(window.__liveTimer);
    const EVL = { page_view: 'opened a page', product_view: 'viewed', add_to_cart: 'added to cart', remove_from_cart: 'removed from cart', begin_checkout: 'started checkout', purchase: 'placed an order', search: 'searched' };
    const fmtT = at => { try { return new Date(String(at).replace(' ', 'T') + 'Z').toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } };
    $('#main').innerHTML = `<div class="head"><div><p class="k">Live tracking</p><h1>Right now on your store</h1></div>
      <div class="acts"><span class="muted small" id="liveStamp"></span></div></div>
      <div id="liveBody"><p class="muted">Loading…</p></div>${utmCard()}`;
    utmWire();
    const draw = async () => {
      let d; try { d = await api('/live'); } catch (e) { return; }
      if (tab !== 'live') { clearInterval(window.__liveTimer); return; }
      const t = d.today;
      const k = (n, l, cls) => `<div class="card lk ${cls || ''}"><span class="n">${n}</span><span class="t">${l}</span></div>`;
      $('#liveBody').innerHTML = `
        <div class="live-now"><span class="pulse"></span><b>${int(d.online)}</b> ${d.online === 1 ? 'visitor' : 'visitors'} on the site now <span class="muted small">· ${int(d.online15)} in the last 15 min</span></div>
        <div class="kpis lkpis">
          ${k(int(t.visits), 'Visits today')}
          ${k(int(t.products), 'Product views')}
          ${k(int(t.carts), 'Added to cart')}
          ${k(int(t.removed), 'Removed from cart', t.removed ? 'warn' : '')}
          ${k(int(t.checkouts), 'Started checkout')}
          ${k(int(t.purchases), 'Orders today', t.purchases ? 'ok' : '')}
        </div>
        <div class="live-grid">
          <div class="card"><div class="ch"><h2>Where today’s visitors came from</h2></div>
            ${d.sources.length ? table([{ key: 'source', label: 'Source' }, { key: 'visits', label: 'Visits', type: 'int' }, { key: 'carts', label: 'Added', type: 'int' }, { key: 'removed', label: 'Removed', type: 'int' }, { key: 'orders', label: 'Orders', type: 'int' }], d.sources) : '<p class="empty">No visits yet today</p>'}
          </div>
          <div class="card"><div class="ch"><h2>Live activity</h2><span class="muted small">newest first</span></div>
            ${d.feed.length ? `<ul class="feed">${d.feed.map(f => `<li><span class="src">${esc(f.source)}</span><span class="ev"><b>${EVL[f.type] || esc(f.type)}</b>${f.pname ? ` <em>${esc(f.pname)}</em>` : ''}${f.campaign ? ` <span class="place">· ${esc(f.campaign)}</span>` : ''}${f.place ? ` <span class="place">· ${esc(f.place)}</span>` : ''}</span><time>${fmtT(f.at)}</time></li>`).join('')}</ul>` : '<p class="empty">No activity yet</p>'}
          </div>
        </div>
        <div class="card" style="margin-top:16px"><div class="ch"><h2>Campaigns <span class="muted small">today · links with UTM tags</span></h2>${ROLE === 'owner' ? '<a class="small" href="#/reports/utm-campaigns">Full report →</a>' : ''}</div>
          ${(d.campaigns && d.campaigns.length) ? `<div class="tblwrap">${table([{ key: 'source', label: 'Source' }, { key: 'medium', label: 'Medium' }, { key: 'campaign', label: 'Campaign' }, { key: 'content', label: 'Ad / post' }, { key: 'visits', label: 'Visits', type: 'int' }, { key: 'carts', label: 'Added', type: 'int' }, { key: 'orders', label: 'Orders', type: 'int' }, { key: 'sales', label: 'Sales', type: 'inr' }], d.campaigns)}</div>` : '<p class="empty">No visits from tagged links yet today. Make a link below and use it in your ads and posts.</p>'}
        </div>
        <div class="live-grid" style="margin-top:16px">
          <div class="card"><div class="ch"><h2>Visitors by country <span class="muted small">today</span></h2></div>
            ${(d.locations && d.locations.length) ? table([{ key: 'country', label: 'Country' }, { key: 'visits', label: 'Visits', type: 'int' }, { key: 'carts', label: 'Added', type: 'int' }, { key: 'orders', label: 'Orders', type: 'int' }], d.locations) : '<p class="empty">No visits yet today</p>'}
          </div>
          <div class="card"><div class="ch"><h2>Visitors by city <span class="muted small">today · approx. (from IP)</span></h2></div>
            ${(d.cities && d.cities.length) ? table([{ key: 'city', label: 'City' }, { key: 'country', label: 'Country' }, { key: 'visits', label: 'Visits', type: 'int' }], d.cities) : '<p class="empty">City details appear as visitors come in</p>'}
          </div>
        </div>`;
      const st = $('#liveStamp'); if (st) st.textContent = 'Updated ' + new Date().toLocaleTimeString('en-IN');
    };
    await draw();
    window.__liveTimer = setInterval(draw, 5000);
  },

  /* ---------------- ABANDONED CHECKOUTS ---------------- */
  async abandoned() {
    const list = await api('/abandoned');
    const ago = at => { try { const d = new Date(String(at).replace(' ', 'T') + 'Z'); const m = Math.round((Date.now() - d) / 60000); if (m < 1) return 'just now'; if (m < 60) return m + ' min ago'; const h = Math.round(m / 60); if (h < 24) return h + ' hr ago'; return Math.round(h / 24) + ' d ago'; } catch (e) { return ''; } };
    const wa = p => { const d = String(p || '').replace(/\D/g, ''); return d.length === 10 ? '91' + d : d; };
    $('#main').innerHTML = `<div class="head"><div><p class="k">Leads</p><h1>Abandoned checkouts</h1></div><div class="acts"><span class="muted small">${list.length} open</span></div></div>
      <p class="muted small" style="margin:-6px 0 14px">Customers who entered their contact details at checkout but didn’t place the order yet. Reach out to recover the sale.</p>
      ${list.length ? `<div class="ab-list">${list.map(d => {
      const items = (d.items || []).map(i => `${esc(i.name)} ×${i.q}`).join(', ');
      return `<div class="card ab-card">
        <div class="ab-main">
          <div class="ab-who"><b>${esc(d.name || 'No name')}</b>${d.city ? `<span class="muted"> · ${esc(d.city)}${d.pincode ? ' ' + esc(d.pincode) : ''}</span>` : ''}<span class="ab-time muted small">${ago(d.updated_at)}</span></div>
          <div class="ab-contact">${d.phone ? `<span>📞 ${esc(d.phone)}</span>` : ''}${d.email ? `<span>✉ ${esc(d.email)}</span>` : ''}</div>
          ${items ? `<div class="ab-items muted small">${esc(items)}${d.total ? ' · ' + inr(d.total) : ''}</div>` : ''}
          ${d.address ? `<div class="ab-addr muted small">${esc(d.address)}</div>` : ''}
        </div>
        <div class="ab-acts">
          ${d.phone ? `<a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/${wa(d.phone)}?text=${encodeURIComponent('Hi ' + (d.name ? d.name.split(' ')[0] : 'there') + ', this is RIANYA. We saw you were checking out — can we help you complete your order?')}">WhatsApp</a>` : ''}
          ${d.phone ? `<a class="btn ghost sm" href="tel:+${wa(d.phone)}">Call</a>` : ''}
          <button class="btn ghost sm" data-dismiss="${d.id}">Dismiss</button>
        </div>
      </div>`;
    }).join('')}</div>` : '<div class="card"><p class="empty">No abandoned checkouts right now. When someone enters their details at checkout but doesn’t pay, they’ll show here.</p></div>'}`;
    $$('#main [data-dismiss]').forEach(b => b.addEventListener('click', async () => { if (!confirm('Remove this lead from the list?')) return; try { await api('/abandoned/' + b.dataset.dismiss, { method: 'DELETE' }); rerender(); } catch (e) { toast(e.message); } }));
  },

  /* ---------------- TEAM & ACCESS (owner only) ---------------- */
  async team() {
    const list = await api('/team');
    $('#main').innerHTML = `<div class="head"><div><p class="k">Access</p><h1>Team &amp; access</h1></div></div>
      <div class="card np-card" style="margin-bottom:14px"><h2>Add a team member</h2>
        <form id="tmForm" class="np" style="margin-top:12px"><div class="np-grid">
          <label>Name<input id="tmName" placeholder="Agency or person name"></label>
          <label>Email (their login)<input id="tmEmail" type="email" required placeholder="agency@example.com"></label>
          <label>Temporary password<input id="tmPass" type="text" required placeholder="min 8 characters"></label>
          <label>Access level<select id="tmRole"><option value="marketing">Marketing — tracking &amp; customers only</option><option value="owner">Owner — full access</option></select></label>
        </div><div class="row" style="margin-top:6px"><button class="btn" type="submit">Add member</button><span class="muted small">They log in at /admin with this email &amp; password.</span></div></form></div>
      <div class="card tblwrap"><table class="tbl"><thead><tr><th>Name</th><th>Email</th><th>Access</th><th>Status</th><th></th></tr></thead><tbody>
        ${list.length ? list.map(u => `<tr><td>${esc(u.name || '—')}</td><td>${esc(u.email)}</td><td>${u.role === 'owner' ? 'Owner (full)' : 'Marketing (tracking + customers)'}</td><td>${u.active ? 'Active' : 'Disabled'}</td>
          <td class="row" style="gap:6px;justify-content:flex-end"><button class="btn ghost sm" data-tgl="${u.id}" data-act="${u.active ? 0 : 1}">${u.active ? 'Disable' : 'Enable'}</button><button class="btn ghost sm" data-del="${u.id}">Remove</button></td></tr>`).join('') : '<tr><td class="muted" colspan="5">No team members yet. Add your agency above.</td></tr>'}
      </tbody></table></div>
      <p class="muted small" style="margin-top:10px">Marketing members see only Live tracking, Customers, Customer logins, Meta ads and Reviews — not orders, invoices, GST, profit, expenses or product costs.</p>`;
    $('#tmForm').addEventListener('submit', async e => { e.preventDefault(); const b = e.target.querySelector('button[type=submit]'); b.disabled = true; try { await api('/team', { method: 'POST', body: { name: $('#tmName').value, email: $('#tmEmail').value, password: $('#tmPass').value, role: $('#tmRole').value } }); toast('Team member added'); rerender(); } catch (err) { toast(err.message); b.disabled = false; } });
    $$('#main [data-tgl]').forEach(btn => btn.addEventListener('click', async () => { try { await api('/team/' + btn.dataset.tgl, { method: 'PATCH', body: { active: +btn.dataset.act } }); rerender(); } catch (e) { toast(e.message); } }));
    $$('#main [data-del]').forEach(btn => btn.addEventListener('click', async () => { if (!confirm('Remove this team member? They will lose access immediately.')) return; try { await api('/team/' + btn.dataset.del, { method: 'DELETE' }); toast('Removed'); rerender(); } catch (e) { toast(e.message); } }));
  },

  /* ---------------- HOME: today + what needs attention ---------------- */
  async home() {
    const { home: h } = await badges();
    const hr = new Date().getHours();
    const greet = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
    const card = (n, t, d, href, cls) => `<a class="card ac ${cls || ''}" href="${href}"><span class="n">${n}</span><span class="t">${t}</span><span class="muted small">${d}</span><span class="go">Open →</span></a>`;
    $('#main').innerHTML = `<div class="head"><div><p class="k">Home</p><h1>${greet}</h1></div>
      <div class="acts"><a class="btn wa sm" href="#/daily">Daily WhatsApp report</a><a class="btn ghost sm" href="#/expenses">+ Add expense</a><a class="btn ghost sm" href="#/analytics">Full dashboard →</a></div></div>
      <div class="kpis">
        ${kpi(D('total', 'Sales today'), inr(h.today.total), h.today.total, h.yesterday.total)}
        ${kpi(D('orders', 'Orders today'), int(h.today.orders), h.today.orders, h.yesterday.orders)}
        ${kpi('Sales yesterday', inr(h.yesterday.total))}
        ${kpi(D('units', 'Units today'), int(h.today.units), h.today.units, h.yesterday.units)}
      </div>
      <h2 style="margin:6px 0 10px">Needs your attention</h2>
      <div class="acards">
        ${card(h.toPack, 'New orders to pack', h.codToPack ? `${h.codToPack} are COD — call or WhatsApp to confirm before packing` : 'Pack and mark as packed', '#/orders/confirmed', h.toPack ? 'hot' : 'ok')}
        ${card(h.packed, 'Packed, waiting for pickup', h.packedLate ? `${h.packedLate} packed for over 24 hours` : 'Hand over to Delhivery', '#/orders/packed', h.packedLate ? 'hot' : '')}
        ${card(h.inTransit, 'On the way', h.stuck ? `${h.stuck} in transit for 8+ days — check with courier` : 'Shipped or out for delivery', '#/orders/in_transit', h.stuck ? 'hot' : '')}
        ${card(h.low.length, 'Products running low', h.low.length ? h.low.map(p => `${esc(p.name)}: ${p.stock}${p.days != null ? ` (~${p.days} days)` : ''}`).join('<br>') : 'All stock is healthy', '#/products', h.low.length ? 'hot' : 'ok')}
        ${card(h.unread, 'Unread messages', 'From the contact form', '#/messages', h.unread ? 'hot' : 'ok')}
      </div>
      <div class="card"><div class="ch"><h2>Payments that didn’t go through</h2><span class="muted small">Last 3 days · customers who haven’t ordered since</span></div>
        ${h.abandoned.length ? `<div class="tblwrap"><table class="tbl"><thead><tr><th>Order</th><th>When</th><th>Customer</th><th class="num">Amount</th><th></th></tr></thead><tbody>
        ${h.abandoned.map(o => `<tr><td><b>${esc(o.id)}</b><div><span class="st ${o.status}">${ST[o.status]}</span></div></td><td>${when(o.created_at)}</td><td>${esc(o.customer_name)}<div class="muted small">${esc(o.customer_phone)}</div></td><td class="num">${inr(o.total)}</td>
        <td class="num"><a class="btn wa sm" target="_blank" rel="noopener" href="https://wa.me/91${esc(o.customer_phone)}?text=${encodeURIComponent(`Hi ${o.customer_name.split(' ')[0]}, this is RIANYA. Your payment for order ${o.id} (${inr(o.total)}) didn’t go through. Would you like to complete it, or shall we send it as Cash on Delivery?`)}">WhatsApp</a></td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Nothing here — every payment went through.</p>'}</div>`;
  },

  /* ---------------- ANALYTICS DASHBOARD ---------------- */
  async analytics() {
    const o = await api('/reports/overview?' + rq());
    const k = o.kpi, p = o.prev ? o.prev.kpi : null, b = o.breakdown, pb = o.prev ? o.prev.breakdown : null;
    const sp = key => o.series.map(s => s[key]);
    const conv = o.funnel.sessions ? k.orders / o.funnel.sessions * 100 : null;
    const pconv = o.prev && o.prev.funnel.sessions ? p.orders / o.prev.funnel.sessions * 100 : null;
    const curS = o.series.map(s => ({ label: dayLabel(s.k, o.bucket), v: s.total }));
    const prevS = o.prev ? o.prev.series.map(s => ({ label: dayLabel(s.k, o.bucket), v: s.total })) : null;
    const wf = (l, v, cls, href, def) => `<tr class="${cls || ''}"><td>${href ? `<a href="${href}">${def ? D(def, l) : l}</a>` : (def ? D(def, l) : l)}</td><td class="num">${inr(v)}</td></tr>`;
    const F = o.funnel, steps = [['Visits', F.sessions], ['Added to bag', F.cart], ['Reached checkout', F.checkout], ['Placed an order', Math.max(F.purchased, 0)]];
    $('#main').innerHTML = `<div class="head"><div><p class="k">Analytics</p><h1>Dashboard</h1></div><div class="acts"><a class="btn ghost sm" href="#/reports">All reports</a><button class="btn ghost sm" data-act="print">Print</button></div></div>
      ${filterBar()}
      <div class="kpis">
        ${kpi(D('total', 'Total sales'), inr(k.total), k.total, p && p.total, sp('total'))}
        ${kpi(D('orders', 'Orders'), int(k.orders), k.orders, p && p.orders, sp('orders'))}
        ${kpi(D('aov', 'Average order value'), inr(k.aov), k.aov, p && p.aov)}
        ${kpi(D('returning', 'Returning customers'), pct(k.returningRate), k.returningRate, p && p.returningRate)}
        ${kpi(D('conv', 'Conversion rate'), conv == null ? '—' : pct(conv), conv, pconv)}
        ${kpi(D('cod', 'COD share'), pct(k.codShare), k.codShare, p && p.codShare, null, { invert: true })}
        ${kpi(D('rto', 'RTO rate'), pct(k.rtoRate), k.rtoRate, p && p.rtoRate, null, { invert: true, alert: k.rtoRate >= 15 })}
      </div>
      <div class="g g2">
        <div class="card"><div class="ch"><h2>${D('total', 'Total sales over time')}</h2><span class="muted small">${inr(k.total)} · by ${o.bucket}</span></div>
          ${lineChart('cSales', curS, prevS, { money: true, label: 'Total sales over time', curLabel: `${o.range.from} → ${o.range.to}`, prevLabel: o.range.cmp ? `${o.range.cmp.from} → ${o.range.cmp.to}` : '' })}</div>
        <div class="card"><div class="ch"><h2>Where the money went</h2><a class="small" href="#/reports/sales-breakdown">Report →</a></div>
          <table class="wf">
            ${wf('Gross sales', b.gross, '', '#/reports/sales-by-product', 'gross')}
            ${wf('− Discounts (codes + prepaid)', -b.discounts, '', '#/coupons', 'discounts')}
            ${wf('− Returns, RTO & cancellations', -b.reversals, '', '#/delivery', 'reversals')}
            ${wf('Net sales', b.net, 'tot', '', 'net')}
            ${wf('+ Shipping charges', b.shipping)}
            ${wf('+ COD fees', b.codFees)}
            ${wf('Total sales', b.total, 'tot', '', 'total')}
            ${wf('of which GST (included in price)', b.gst, 'sub', '#/gst', 'gst')}
          </table>
          ${pb ? `<p class="muted xs" style="margin:8px 0 0">Comparison period total: ${inr(pb.total)}</p>` : ''}</div>
      </div>
      <div class="g g11">
        <div class="card"><div class="ch"><h2>${D('net', 'Net sales by product')}</h2><a class="small" href="#/reports/sales-by-product">Report →</a></div>
          ${hbars(o.products.slice(0, 7), r => r.name.replace('RIANYA ', ''), r => r.net, (v, r) => `${inr(v)} <span class="muted xs">· ${r.units} sold</span>`)}</div>
        <div class="card"><div class="ch"><h2>How customers pay</h2><a class="small" href="#/reports/sales-by-payment">Report →</a></div>
          ${donut(o.payments.map(x => ({ l: x.name, v: x.orders, f: int(x.orders) + ' orders' })), { v: int(k.orders), l: 'orders' })}
          ${o.payments.find(x => x.key === 'cod') ? `<p class="muted small" style="margin:10px 0 0">COD orders that came back (RTO): <b class="bad">${o.payments.find(x => x.key === 'cod').rto}</b> · Tip: a small prepaid discount moves buyers away from COD.</p>` : ''}</div>
      </div>
      <div class="g g11">
        <div class="card"><div class="ch"><h2>${D('conv', 'Shopper journey')}</h2><span class="muted small">${pct(conv)} of visits placed an order</span></div>
          ${F.sessions ? `<div class="funnel">${steps.map(([l, n], i) => `<div class="fs"><span>${l}</span><span class="bar"><i style="width:${Math.max(1.5, n / F.sessions * 100)}%"></i></span><span class="r"><b>${int(n)}</b> · ${pct(n / F.sessions * 100)}${i && steps[i - 1][1] ? `<br><span class="muted xs">${pct(n / steps[i - 1][1] * 100)} of previous</span>` : ''}</span></div>`).join('')}</div>` : '<p class="empty">Visitor tracking starts after this update. Numbers appear as people visit the site.</p>'}</div>
        <div class="card"><div class="ch"><h2>Where visitors come from</h2><a class="small" href="#/reports/traffic-sources">Report →</a></div>
          ${hbars(o.traffic.sources.slice(0, 7), r => r.source, r => r.sessions, (v, r) => `${int(v)} <span class="muted xs">· ${r.orders} bought</span>`)}
          ${o.traffic.devices.length ? `<p class="muted small" style="margin:12px 0 0">Devices: ${o.traffic.devices.map(d => `${esc(d.name)} ${Math.round(d.n / o.traffic.devices.reduce((s, x) => s + x.n, 0) * 100)}%`).join(' · ')}</p>` : ''}</div>
      </div>
      <div class="card"><div class="ch"><h2>Top states</h2><a class="small" href="#/reports/sales-by-state">Report →</a></div>
        ${table([{ key: 'state', label: 'State' }, { key: 'orders', label: 'Orders', type: 'int' }, { key: 'total', label: 'Total sales', type: 'inr' }, { key: 'cod', label: 'COD orders', type: 'int' }, { key: 'rtoRate', label: 'RTO %', type: 'pct' }], o.states)}</div>`;
  },

  /* ---------------- REPORTS LIBRARY + REPORT PAGE ---------------- */
  async reports() {
    if (sub) return reportPage(sub);
    const lib = await api('/reports/library');
    const cats = [...new Set(lib.map(r => r.cat))];
    $('#main').innerHTML = `<div class="head"><div><p class="k">Analytics</p><h1>Reports</h1></div><input id="libQ" placeholder="Search reports…" style="max-width:300px"></div>
      <div id="libBox">${cats.map(c => `<h3 style="margin:16px 0 8px">${esc(c)}</h3><div class="lib">${lib.filter(r => r.cat === c).map(r => `<a class="card" href="#/reports/${r.id}" data-name="${esc((r.name + ' ' + r.q + ' ' + r.cat).toLowerCase())}"><span class="c">${esc(r.cat)}</span><b>${esc(r.name)}</b><span class="muted small">${esc(r.q)}</span></a>`).join('')}</div>`).join('')}</div>`;
    $('#libQ').addEventListener('input', e => { const q = e.target.value.toLowerCase(); $$('#libBox .lib a').forEach(a => { a.hidden = !a.dataset.name.includes(q); }); });
  },

  /* ---------------- ORDERS ---------------- */
  async orders() {
    const view = sub || 'confirmed';
    const { counts: c } = await badges();
    const q = ORD.q;
    const list = await api(`/orders?status=${encodeURIComponent(view)}&q=${encodeURIComponent(q)}&pay=${ORD.pay}${ORD.useRange ? '&' + rq() : ''}`);
    const V = [['confirmed', 'New · to pack', c.confirmed], ['packed', 'Packed', c.packed], ['in_transit', 'In transit', (c.shipped || 0) + (c.out_for_delivery || 0)], ['delivered', 'Delivered', c.delivered], ['rto', 'RTO', c.rto], ['returned', 'Returned', c.returned], ['pending_payment', 'Awaiting payment', c.pending_payment], ['payment_failed', 'Payment failed', c.payment_failed], ['cancelled', 'Cancelled', c.cancelled], ['all', 'All']];
    const tot = list.reduce((s, o) => s + (['cancelled', 'returned', 'rto', 'pending_payment', 'payment_failed'].includes(o.status) ? 0 : o.total), 0);
    ORD.sel = new Set([...ORD.sel].filter(id => list.some(o => o.id === id)));
    $('#main').innerHTML = `<div class="head"><div><p class="k">Orders</p><h1>Orders</h1></div>
      <div class="acts"><input id="oq" placeholder="Search order, name, mobile, city, pincode, AWB" value="${esc(q)}" style="min-width:260px"><a class="btn ghost sm" href="/api/admin/export/orders.csv">Export CSV</a></div></div>
      <div class="chips">${V.map(([v, l, n]) => `<a class="chip ${view === v ? 'on' : ''}" href="#/orders/${v}">${l}${n ? `<b>${n}</b>` : ''}</a>`).join('')}</div>
      <div class="chips"><button class="chip ${ORD.pay === '' ? 'on' : ''}" data-pay="">All payments</button><button class="chip ${ORD.pay === 'cod' ? 'on' : ''}" data-pay="cod">COD only</button><button class="chip ${ORD.pay === 'prepaid' ? 'on' : ''}" data-pay="prepaid">Prepaid only</button>
        <button class="chip ${ORD.useRange ? 'on' : ''}" data-act="ordrange">📅 ${ORD.useRange ? esc(rangeLabel()) : 'Any date'}</button></div>
      <div class="card tblwrap">${list.length ? `<p class="muted small" style="margin:0 0 6px">${list.length} orders · ${inr(tot)} in sales</p><table class="tbl ocards"><thead><tr><th><input type="checkbox" id="selAll" aria-label="Select all"></th><th>Order</th><th>Date</th><th>Customer</th><th>Items</th><th>Payment</th><th>Status</th><th class="num">Total</th></tr></thead><tbody>
      ${list.map(o => `<tr class="click ${ORD.sel.has(o.id) ? 'sel' : ''}" data-oid="${esc(o.id)}"><td><input type="checkbox" data-sel="${esc(o.id)}" ${ORD.sel.has(o.id) ? 'checked' : ''} aria-label="Select ${esc(o.id)}"></td><td><b>${esc(o.id)}</b>${o.awb ? `<div class="muted xs">AWB ${esc(o.awb)}</div>` : ''}</td><td>${when(o.created_at)}</td>
        <td>${esc(o.customer_name)}<div class="muted small">${esc(o.city)} ${esc(o.pincode)} · ${esc(o.customer_phone)}</div></td><td>${o.items.map(i => esc(i.name.replace('RIANYA ', '')) + ' ×' + i.q).join('<br>')}</td>
        <td><span class="tag ${o.pay_method === 'cod' ? 'cod' : 'pre'}">${PAY[o.pay_method] || o.pay_method}</span><div class="muted xs">${esc(o.payment_status)}</div></td><td><span class="st ${o.status}">${ST[o.status] || o.status}</span></td><td class="num">${inr(o.total)}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">No orders here.</p>'}</div>
      <div class="bulk" id="bulk" ${ORD.sel.size ? '' : 'hidden'}><b id="bulkN">${ORD.sel.size} selected</b>
        <button class="btn sm" data-bulk="packed">Mark packed</button><button class="btn sm" data-bulk="shipped">Mark shipped</button><button class="btn sm" data-bulk="delivered">Mark delivered</button>
        <button class="btn ghost sm" data-bulk="rto">Mark RTO</button><button class="btn ghost sm" data-bulk="cancelled">Cancel</button><button class="btn ghost sm" data-act="clearsel">Clear</button></div>`;
    const qi = $('#oq'); qi.addEventListener('keydown', e => { if (e.key === 'Enter') { ORD.q = qi.value.trim(); rerender(); } });
  },

  /* ---------------- PRODUCTS & STOCK ---------------- */
  async products() {
    const [list, inv, moves] = await Promise.all([api('/products'), api('/reports/inventory'), api('/stock-moves')]);
    const I = Object.fromEntries(inv.map(x => [x.id, x]));
    const prods = list.filter(p => p.kind === 'product'), sets = list.filter(p => p.kind === 'set');
    const stockVal = inv.reduce((s, x) => s + x.value, 0), retailVal = inv.reduce((s, x) => s + x.retailValue, 0);
    const row = p => { const x = I[p.id]; return `<tr><td><b>${esc(p.name)}</b><div class="muted small">${esc(p.sku || '')}${p.size ? ' · ' + esc(p.size) : ''}</div></td>
      <td><input type="number" min="1" value="${p.price}" id="pr-${p.id}" style="width:92px" aria-label="Price"></td><td><input type="number" min="0" value="${p.mrp || 0}" id="mr-${p.id}" style="width:92px" aria-label="MRP"></td>
      ${p.kind === 'product' ? `<td><input type="number" min="0" step="0.01" value="${p.cost || 0}" id="co-${p.id}" style="width:86px" aria-label="Cost per unit"></td>
        <td class="num"><b style="font-size:18px">${p.stock}</b>${x && x.low ? ' <span class="st rto">Low</span>' : ''}</td><td class="num">${x ? x.sold30 : 0}</td><td class="num">${x && x.daysCover != null ? `<b class="${x.daysCover <= 14 ? 'bad' : ''}">${x.daysCover}</b>` : '—'}</td>
        <td><input type="number" min="0" value="${p.reorder_level}" id="ro-${p.id}" style="width:72px" aria-label="Reorder level"></td>`
        : `<td class="muted small">from items</td><td class="num">${p.available}</td><td></td><td></td><td></td>`}
      <td><select id="ac-${p.id}" aria-label="Status"><option value="1" ${p.active ? 'selected' : ''}>On sale</option><option value="0" ${p.active ? '' : 'selected'}>Hidden</option></select></td>
      <td><button class="btn sm" data-save="${p.id}">Save</button></td></tr>`; };
    $('#main').innerHTML = `<div class="head"><div><p class="k">Store</p><h1>Products &amp; stock</h1></div><a class="btn ghost sm" href="#/reports/inventory-cover">Stock report →</a></div>
      <div class="kpis">${inv.map(x => kpi(esc(x.name.replace(/^(Hydrating|Radiance|Silk-Shield) /, '')), `${int(x.stock)} <span class="muted small" style="font-family:Jost">in stock</span>`, null, null, null, { alert: x.low }).replace('<div class="s"><span></span></div>', `<div class="s"><span class="muted small">${x.daysCover != null ? `${D('cover', '~' + x.daysCover + ' days left')}` : 'No sales yet'}</span><span class="muted xs">${D('sell', pct(x.sellThrough) + ' sold')}</span></div>`)).join('')}
        ${kpi('Stock value', inr(stockVal), null, null, null)}${kpi('At selling price', inr(retailVal), null, null, null)}</div>
      ${inv.some(x => x.low) ? `<p class="note bad" style="margin:0 0 14px"><b>Reorder soon:</b> ${inv.filter(x => x.low).map(x => `${esc(x.name)} (${x.stock} left${x.daysCover != null ? `, ~${x.daysCover} days` : ''})`).join(' · ')}</p>` : ''}
      <div class="card np-card" style="margin-bottom:14px"><details><summary><h2 style="display:inline">Add a new product</h2></summary>
        <form id="npForm" class="np" style="margin-top:14px">
          <div class="np-grid">
            <label>Product name<input id="npName" required placeholder="e.g. Vitamin C Glow Serum"></label>
            <label>Category<select id="npCat"><option value="cleanser">Cleanser</option><option value="serum" selected>Serum</option><option value="moisturiser">Moisturiser</option><option value="other">Other</option></select></label>
            <label>Size<input id="npSize" placeholder="e.g. 30 ml"></label>
            <label>Price ₹<input id="npPrice" type="number" min="1" required></label>
            <label>MRP ₹ (optional)<input id="npMrp" type="number" min="0" placeholder="same as price if blank"></label>
            <label>Opening stock<input id="npStock" type="number" min="0" value="0"></label>
          </div>
          <label>Short line — shown on cards<input id="npShort" maxlength="160" placeholder="For dullness and uneven tone."></label>
          <label>Full description<textarea id="npAbout" rows="3" placeholder="What it is, who it's for, how it helps."></textarea></label>
          <label>How to use<textarea id="npUse" rows="2" placeholder="Apply a few drops to clean skin…"></textarea></label>
          <div class="np-grid">
            <label>Benefits — one per line<textarea id="npBen" rows="3" placeholder="Lightweight&#10;Fast-absorbing"></textarea></label>
            <label>Claims — one per line<textarea id="npClaims" rows="3" placeholder="Fragrance-free&#10;pH-balanced"></textarea></label>
          </div>
          <label>Photos (up to 3) — first one is the main image<input id="npImgs" type="file" accept="image/jpeg,image/png,image/webp" multiple></label>
          <div id="npThumbs" class="np-thumbs"></div>
          <div class="row" style="margin-top:6px"><button class="btn" type="submit">Add product</button><span id="npMsg" class="muted small"></span></div>
        </form></details></div>
      <div class="card" style="margin-bottom:14px"><h2>Add or remove stock</h2>
        <form id="stkForm" class="row"><label>Product<select id="sP">${prods.map(p => `<option value="${p.id}">${esc(p.name)} (now ${p.stock})</option>`).join('')}</select></label>
        <label>Quantity (+ add, − remove)<input id="sQ" type="number" placeholder="e.g. 100 or -2" required></label>
        <label>Reason<input id="sR" placeholder="New batch received / damaged / samples"></label><button class="btn">Update stock</button></form></div>
      <div class="card tblwrap"><table class="tbl"><thead><tr><th>Product</th><th>Price ₹</th><th>MRP ₹</th><th>Cost ₹/unit</th><th class="num">Stock</th><th class="num">Sold 30d</th><th class="num">${D('cover', 'Days left')}</th><th>Reorder at</th><th>Status</th><th></th></tr></thead><tbody>
        ${prods.map(row).join('')}<tr><td colspan="10" class="muted small" style="padding-top:22px">Sets &amp; duos — stock comes from the single products inside</td></tr>${sets.map(row).join('')}</tbody></table>
        <p class="muted small" style="margin:10px 0 0">Enter your <b>cost per unit</b> (manufacturing + packaging) so the True profit report is accurate.</p></div>
      <div class="card" style="margin-top:14px"><h2>Recent stock movements</h2><div class="tblwrap"><table class="tbl">${moves.slice(0, 15).map(m => `<tr><td>${when(m.at)}</td><td>${esc(m.product_id)}</td><td class="num ${m.qty < 0 ? 'bad' : 'good'}">${m.qty > 0 ? '+' : ''}${m.qty}</td><td>${esc(m.reason)}</td></tr>`).join('') || '<tr><td class="muted">No movements yet.</td></tr>'}</table></div></div>`;
    $('#stkForm').addEventListener('submit', async e => { e.preventDefault(); try { const r = await api(`/products/${$('#sP').value}/stock`, { method: 'POST', body: { qty: $('#sQ').value, reason: $('#sR').value } }); toast('Stock updated: now ' + r.stock); rerender(); } catch (err) { toast(err.message); } });
    { const NPI = [];
      const im = $('#npImgs'); if (im) im.addEventListener('change', async e => {
        const files = [...e.target.files].slice(0, 3 - NPI.length); const msg = $('#npMsg'); if (msg) msg.textContent = 'Uploading photos…';
        for (const f of files) { try { const data = await cResize(f); const r = await api('/content/upload', { method: 'POST', body: { data } }); if (r.src) NPI.push(r.src); } catch (err) { toast(err.message); } }
        $('#npThumbs').innerHTML = NPI.map(s => `<img src="${imgSrc(s)}" alt="">`).join(''); if (msg) msg.textContent = NPI.length + ' photo(s) ready'; e.target.value = '';
      });
      const npf = $('#npForm'); if (npf) npf.addEventListener('submit', async e => {
        e.preventDefault(); const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
        try { const r = await api('/products/new', { method: 'POST', body: { name: $('#npName').value, cat: $('#npCat').value, size: $('#npSize').value, price: $('#npPrice').value, mrp: $('#npMrp').value || undefined, stock: $('#npStock').value, short: $('#npShort').value, about: $('#npAbout').value, use: $('#npUse').value, ben: $('#npBen').value, claims: $('#npClaims').value, imgs: NPI } });
          toast('Product added — now live on the shop'); rerender(); } catch (err) { toast(err.message); btn.disabled = false; }
      });
    }
  },

  /* ---------------- CUSTOMERS (RFM + cohorts) ---------------- */
  async customers() {
    const c = await api('/reports/customers');
    const order = ['Champions', 'Loyal', 'New', 'Promising', 'Needs attention', 'At risk', 'Almost lost', 'Dormant'];
    const G = Object.fromEntries(c.groups.map(g => [g.group, g]));
    const HELP = { Champions: 'Bought recently, often and spend the most', Loyal: 'Order regularly', New: 'First order in the last 30 days', Promising: 'Recent buyers, not yet frequent', 'Needs attention': 'Were good, slowing down', 'At risk': 'Used to spend a lot, gone quiet', 'Almost lost': 'Haven’t ordered in a long time', Dormant: 'Long gone, low spend' };
    const MSG = { Champions: 'Thank you for being one of our favourite customers! Here’s early access to our next launch.', Loyal: 'Time to restock your RIANYA ritual? Reply and we’ll send your favourites.', New: 'How is your RIANYA routine going? Reply with any questions — we’re happy to help.', Promising: 'Ready for the next step in your ritual? Our Complete Ritual saves you ₹248.', 'Needs attention': 'We miss you! Your skin might be ready for a refill.', 'At risk': 'It’s been a while — here’s 10% off your next order with code COMEBACK10.', 'Almost lost': 'We’d love to have you back — 15% off with code MISSYOU15.', Dormant: 'A little hello from RIANYA — 15% off with code MISSYOU15.' };
    const grp = CUST.group;
    const list = (grp ? c.list.filter(x => x.group === grp) : c.list).filter(x => !CUST.q || (x.name + x.phone + x.city).toLowerCase().includes(CUST.q.toLowerCase()));
    const heat = v => v == null ? '' : `background:rgba(38,54,42,${Math.min(.85, .08 + v / 40)});color:${v > 18 ? '#fff' : 'inherit'}`;
    $('#main').innerHTML = `<div class="head"><div><p class="k">Store</p><h1>Customers · ${int(c.total)}</h1></div><div class="acts"><a class="btn ghost sm" href="#/reports/customers-top">Export list</a></div></div>
      <div class="kpis">${kpi('Customers', int(c.total))}${kpi('Ordered more than once', int(c.repeat))}${kpi(D('returning', 'Repeat rate'), pct(c.total ? c.repeat / c.total * 100 : 0))}${kpi('Champions', int((G.Champions || {}).customers || 0))}</div>
      <div class="card" style="margin-bottom:14px"><div class="ch"><h2>Customer groups</h2><span class="muted small">Tap a group to see who is in it and message them</span></div>
        <div class="rfm">${order.map(g => { const x = G[g] || { customers: 0, spent: 0 }; return `<button class="${grp === g ? 'on' : ''}" data-grp="${g}" title="${HELP[g]}"><span class="small">${g}</span><b>${int(x.customers)}</b><small>${inr(x.spent)} spent</small><small>${HELP[g]}</small></button>`; }).join('')}</div></div>
      <div class="card" style="margin-bottom:14px"><div class="ch"><h2>Do customers come back?</h2><span class="muted small">% of each month’s new customers who ordered again</span></div>
        ${c.cohorts.length ? `<div class="tblwrap"><table class="coh"><thead><tr><th>First order</th><th>Customers</th>${[1, 2, 3, 4, 5, 6].map(n => `<th>Month ${n}</th>`).join('')}</tr></thead><tbody>
        ${c.cohorts.map(r => `<tr><th>${dayLabel(r.month, 'month')}</th><td>${r.size}</td>${r.ret.map(v => `<td style="${heat(v)}">${v == null ? '' : pct(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        <p class="muted small" style="margin:8px 0 0">Skincare usually runs out in 30–60 days — Month 1 and Month 2 are the ones to grow.</p>` : '<p class="empty">Appears after your first orders.</p>'}</div>
      <div class="card" style="margin-bottom:14px"><div class="ch"><h2>${grp ? esc(grp) : 'All customers'} · ${int(list.length)}</h2><div class="acts"><input id="cq" placeholder="Search name, mobile, city" value="${esc(CUST.q)}">${grp ? '<button class="btn ghost sm" data-grp="">Show all</button>' : ''}</div></div>
        ${grp ? `<p class="note" style="margin:0 0 10px">Suggested message: “${esc(MSG[grp])}”</p>` : ''}
        <div class="tblwrap"><table class="tbl"><thead><tr><th>Customer</th><th>City</th><th class="num">Orders</th><th class="num">Spent</th><th class="num">Last order</th><th>Group</th><th></th></tr></thead><tbody>
        ${list.slice(0, CUST.show).map(x => `<tr><td><b>${esc(x.name)}</b><div class="muted small">${esc(x.phone)}</div></td><td>${esc(x.city)}</td><td class="num">${x.orders}</td><td class="num">${inr(x.spent)}</td><td class="num">${x.days} days ago</td><td><span class="tag">${esc(x.group)}</span></td>
          <td class="num"><a class="btn wa sm" target="_blank" rel="noopener" href="https://wa.me/91${esc(x.phone)}?text=${encodeURIComponent(`Hi ${x.name.split(' ')[0]}, ${MSG[x.group] || ''}`)}">WhatsApp</a></td></tr>`).join('') || '<tr><td colspan="7" class="empty">No customers here yet.</td></tr>'}</tbody></table></div>${list.length > CUST.show ? `<p style="text-align:center;margin:12px 0 0"><button class="btn ghost sm" data-act="more">Show more (${int(list.length - CUST.show)} more)</button></p>` : ''}</div>
`;
    const ci = $('#cq'); ci.addEventListener('keydown', e => { if (e.key === 'Enter') { CUST.q = ci.value.trim(); rerender(); } });
  },

  /* ---------------- DISCOUNT CODES (with performance) ---------------- */
  async coupons() {
    const d = await api('/reports/discounts?' + rq());
    $('#main').innerHTML = `<div class="head"><div><p class="k">Marketing</p><h1>Discount codes</h1></div></div>
      ${filterBar()}
      <div class="kpis">${kpi('Orders with a code', int(d.withCode))}${kpi('Orders without a code', int(d.withoutCode))}${kpi('Revenue from codes', inr(d.codes.reduce((s, x) => s + x.revenue, 0)))}${kpi('Discount given', inr(d.codes.reduce((s, x) => s + x.given, 0)))}</div>
      <div class="card" style="margin-bottom:14px"><h2>Create or update a code</h2><form id="cpForm" class="row"><label>Code<input id="cC" placeholder="DIWALI20" required></label><label>Discount %<input id="cP" type="number" min="1" max="70" required></label><label>Valid till (optional)<input id="cE" type="datetime-local"></label><label>Note<input id="cN" placeholder="Instagram campaign"></label><button class="btn">Save code</button></form></div>
      <div class="card tblwrap"><table class="tbl"><thead><tr><th>Code</th><th>Status</th><th class="num">Off</th><th class="num">Orders</th><th class="num">Revenue</th><th class="num">Discount given</th><th class="num">Avg order</th><th class="num">₹ per ₹1 off</th><th>Valid till</th><th></th></tr></thead><tbody>
      ${d.codes.map(c => `<tr><td><b>${esc(c.code)}</b><div class="muted xs">${esc(c.note || '')}</div></td><td>${c.active ? '<span class="st delivered">Active</span>' : '<span class="st cancelled">Off</span>'}</td><td class="num">${c.percent != null ? c.percent + '%' : '—'}</td><td class="num">${c.used}</td><td class="num">${inr(c.revenue)}</td><td class="num">${inr(c.given)}</td><td class="num">${c.used ? inr(c.aov) : '—'}</td><td class="num">${c.roi != null ? c.roi.toFixed(1) + '×' : '—'}</td>
        <td>${c.expires_at ? esc(new Date(c.expires_at).toLocaleDateString('en-IN')) : 'No end'}</td>
        <td class="num">${c.percent != null ? `<button class="btn ghost sm" data-cptog="${esc(c.code)}" data-p="${c.percent}" data-a="${c.active}" data-e="${esc(c.expires_at || '')}" data-n="${esc(c.note || '')}">${c.active ? 'Turn off' : 'Turn on'}</button> <button class="btn danger sm" data-cpdel="${esc(c.code)}">Delete</button>` : ''}</td></tr>`).join('')}</tbody></table>
      <p class="muted small" style="margin:10px 0 0">“₹ per ₹1 off” = revenue from orders with the code ÷ discount given. Higher is better.</p></div>`;
    $('#cpForm').addEventListener('submit', async e => { e.preventDefault(); try { const ev = $('#cE').value; await api('/coupons', { method: 'POST', body: { code: $('#cC').value, percent: $('#cP').value, expires_at: ev ? new Date(ev).toISOString() : null, note: $('#cN').value } }); toast('Code saved'); rerender(); } catch (err) { toast(err.message); } });
  },

  /* ---------------- DELIVERY & RTO ---------------- */
  async delivery() {
    const d = await api('/reports/delivery?' + rq());
    const s = d.statuses;
    const cod = d.byPay.find(x => x.key === 'cod') || {}, pre = d.byPay.find(x => x.key === 'prepaid') || {};
    $('#main').innerHTML = `<div class="head"><div><p class="k">Analytics</p><h1>Delivery &amp; RTO</h1></div><div class="acts"><button class="btn ghost sm" data-act="print">Print</button></div></div>
      ${filterBar()}
      <div class="kpis">${kpi(D('rto', 'RTO rate'), pct(d.rtoRate), null, null, null, { alert: d.rtoRate >= 15 })}${kpi('Shipped', int(d.shipped))}${kpi('Delivered', int(s.delivered))}${kpi('Came back (RTO)', int(s.rto), null, null, null, { alert: s.rto > 0 })}
        ${kpi('Order → shipped', d.medianShipHours != null ? Math.round(d.medianShipHours) + ' hrs' : '—')}${kpi('Shipped → delivered', d.medianDeliverDays != null ? d.medianDeliverDays.toFixed(1) + ' days' : '—')}</div>
      <div class="g g11">
        <div class="card"><h2>COD vs prepaid</h2>
          <table class="wf"><tr><td></td><td class="num"><b>COD</b></td><td class="num"><b>Prepaid</b></td></tr>
          <tr><td>Orders</td><td class="num">${int(cod.orders)}</td><td class="num">${int(pre.orders)}</td></tr><tr><td>Shipped</td><td class="num">${int(cod.shipped)}</td><td class="num">${int(pre.shipped)}</td></tr>
          <tr><td>Delivered</td><td class="num">${int(cod.delivered)}</td><td class="num">${int(pre.delivered)}</td></tr><tr><td>Came back (RTO)</td><td class="num bad">${int(cod.rto)}</td><td class="num">${int(pre.rto)}</td></tr>
          <tr class="tot"><td>RTO rate</td><td class="num bad">${pct(cod.rtoRate)}</td><td class="num">${pct(pre.rtoRate)}</td></tr></table>
          ${cod.rtoRate > pre.rtoRate + 5 ? `<p class="note" style="margin:12px 0 0">COD parcels come back ${pre.rtoRate ? (cod.rtoRate / Math.max(pre.rtoRate, .1)).toFixed(0) + '×' : 'far'} more often. Ideas: confirm every COD order on WhatsApp before packing, keep the prepaid discount, or turn off COD for high-RTO pincodes below.</p>` : ''}</div>
        <div class="card"><h2>Right now</h2>${hbars([{ l: 'New · to pack', v: s.toPack }, { l: 'Packed', v: s.packed }, { l: 'In transit', v: s.inTransit }, { l: 'Delivered', v: s.delivered }, { l: 'RTO', v: s.rto }, { l: 'Returned', v: s.returned }, { l: 'Cancelled', v: s.cancelled }], r => r.l, r => r.v, v => int(v))}<p class="muted xs" style="margin:8px 0 0">For orders placed in the selected dates.</p></div>
      </div>
      <div class="card" style="margin-bottom:14px"><div class="ch"><h2>RTO by state</h2><a class="small" href="#/reports/delivery-rto">Report →</a></div>
        ${table([{ key: 'state', label: 'State' }, { key: 'orders', label: 'Orders', type: 'int' }, { key: 'shipped', label: 'Shipped', type: 'int' }, { key: 'rto', label: 'RTO', type: 'int' }, { key: 'rtoRate', label: 'RTO %', type: 'pct' }, { key: 'cod', label: 'COD orders', type: 'int' }], d.byState)}</div>
      <div class="card"><div class="ch"><h2>Pincodes to watch</h2><a class="small" href="#/reports/risky-pincodes">Export →</a></div>
        ${table([{ key: 'pincode', label: 'Pincode' }, { key: 'city', label: 'City' }, { key: 'state', label: 'State' }, { key: 'shipped', label: 'Shipped', type: 'int' }, { key: 'rto', label: 'RTO', type: 'int' }, { key: 'rtoRate', label: 'RTO %', type: 'pct' }, { key: 'cod', label: 'COD', type: 'int' }], d.riskyPins)}</div>`;
  },

  /* ---------------- GST ---------------- */
  async gst() {
    const g = await api('/reports/gst?' + rq());
    $('#main').innerHTML = `<div class="head"><div><p class="k">Finance</p><h1>GST &amp; tax</h1><p class="muted small" style="margin:4px 0 0">GSTIN ${esc(g.gstin)} · ${esc(g.homeState)} · HSN ${esc(g.hsn)} @ ${g.rate}% · prices include GST</p></div>
      <div class="acts"><a class="btn sm" href="/api/admin/reports/run/gst-state.csv?${rq()}">Download B2C (state-wise) CSV</a><a class="btn ghost sm" href="/api/admin/reports/run/gst-hsn.csv?${rq()}">Download HSN CSV</a><button class="btn ghost sm" data-act="print">Print</button></div></div>
      ${filterBar()}
      <div class="kpis">${kpi('Invoices', int(g.invoices))}${kpi('Invoice value', inr2(g.invoiceValue))}${kpi('Taxable value', inr2(g.taxable))}${kpi('IGST (other states)', inr2(g.igst))}${kpi('CGST + SGST (' + esc(g.homeState) + ')', inr2(g.cgst + g.sgst))}${kpi('Total GST', inr2(g.totalTax))}</div>
      <div class="card" style="margin-bottom:14px"><h2>B2C sales by place of supply (GSTR-1 · Table 7)</h2>
        ${table([{ key: 'state', label: 'Place of supply' }, { key: 'type', label: 'Type' }, { key: 'invoices', label: 'Invoices', type: 'int' }, { key: 'invoiceValue', label: 'Invoice value', type: 'inr2' }, { key: 'taxable', label: 'Taxable value', type: 'inr2' }, { key: 'igst', label: 'IGST', type: 'inr2' }, { key: 'cgst', label: 'CGST', type: 'inr2' }, { key: 'sgst', label: 'SGST', type: 'inr2' }], g.byState,
          { sum: { ...sumBy(g.byState, ['invoices', 'invoiceValue', 'taxable', 'igst', 'cgst', 'sgst']) } })}</div>
      <div class="card" style="margin-bottom:14px"><h2>HSN summary (GSTR-1 · Table 12)</h2>
        ${table([{ key: 'hsn', label: 'HSN' }, { key: 'description', label: 'Description' }, { key: 'uqc', label: 'UQC' }, { key: 'qty', label: 'Qty', type: 'int' }, { key: 'value', label: 'Total value', type: 'inr2' }, { key: 'taxable', label: 'Taxable', type: 'inr2' }, { key: 'igst', label: 'IGST', type: 'inr2' }, { key: 'cgst', label: 'CGST', type: 'inr2' }, { key: 'sgst', label: 'SGST', type: 'inr2' }], g.hsnSummary)}</div>
      <p class="note">Cancelled, returned and RTO orders are left out. Shipping and COD fees are taxed at the product rate. Please have your CA check these numbers before filing. GST rate, HSN and home state can be changed in <a href="#/settings">Settings</a>.</p>`;
  },

  /* ---------------- TRUE PROFIT ---------------- */
  async profit() {
    const p = await api('/reports/profit?' + rq());
    const c = p.settings;
    const wf = (l, v, cls) => `<tr class="${cls || ''}"><td>${l}</td><td class="num">${inr(v)}</td></tr>`;
    $('#main').innerHTML = `<div class="head"><div><p class="k">Finance</p><h1>True profit</h1></div><div class="acts"><button class="btn ghost sm" data-act="print">Print</button></div></div>
      ${filterBar()}
      ${p.missingCost.length ? `<p class="note bad" style="margin:0 0 14px">Add the cost per unit for <b>${p.missingCost.map(esc).join(', ')}</b> in <a href="#/products">Products &amp; stock</a> — until then profit looks higher than it is.</p>` : ''}
      <div class="kpis">${kpi('Profit', inr(p.profit))}${kpi('Profit margin', pct(p.margin))}${kpi('Orders that sold', int(p.orders))}${kpi('Profit per order', inr(p.orders ? p.profit / p.orders : 0))}</div>
      <div class="g g11"><div class="card"><h2>From sales to profit</h2><table class="wf">
        ${wf('Sales (excluding GST)', p.revenueExGst)}${wf('− Product cost', -p.cogs)}${wf(`− Courier (₹${c.ship_cost} per order)`, -p.shipping)}${wf(`− Payment gateway (${c.gateway_pct}% of prepaid)`, -p.gateway)}${wf(`− COD handling (₹${c.cod_cost} per COD order)`, -p.codCost)}${wf(`− RTO losses (₹${c.ship_cost + c.rto_cost} per RTO)`, -p.rtoLoss)}${wf('− Other expenses <a class="small" href="#/expenses">(from Expenses)</a>', -p.otherExpenses)}${wf('Profit', p.profit, 'tot')}
        ${wf('GST collected (paid to government)', p.gst, 'sub')}</table></div>
        <div class="card"><h2>Your cost settings</h2><p class="muted small">Average costs per order. Update them when your courier or payment rates change.</p>
          <form id="pcForm" style="display:grid;gap:10px"><div class="row"><label>Courier cost per order ₹<input type="number" id="pc1" value="${c.ship_cost}"></label><label>Gateway fee %<input type="number" step="0.01" id="pc2" value="${c.gateway_pct}"></label></div>
          <div class="row"><label>COD handling per order ₹<input type="number" id="pc3" value="${c.cod_cost}"></label><label>Extra loss per RTO ₹<input type="number" id="pc4" value="${c.rto_cost}"></label></div><button class="btn" style="justify-self:start">Save &amp; recalculate</button></form></div></div>`;
    $('#pcForm').addEventListener('submit', async e => { e.preventDefault(); await api('/reports/settings', { method: 'POST', body: { ship_cost: $('#pc1').value, gateway_pct: $('#pc2').value, cod_cost: $('#pc3').value, rto_cost: $('#pc4').value } }); toast('Saved'); rerender(); });
  },


  /* ---------------- EXPENSES ---------------- */
  async expenses() {
    const [e, o] = await Promise.all([api('/expenses?' + rq()), api('/reports/overview?' + rq())]);
    const sales = o.kpi.total, top = e.summary.byCat[0];
    $('#main').innerHTML = `<div class="head"><div><p class="k">Finance</p><h1>Expenses</h1></div><div class="acts"><a class="btn ghost sm" href="/api/admin/reports/run/expenses.csv?${rq()}">Export CSV</a><a class="btn ghost sm" href="#/daily">Daily report →</a></div></div>
      ${filterBar()}
      <div class="kpis">${kpi('Total expenses', inr(e.summary.total))}${kpi(D('total', 'Total sales'), inr(sales))}${kpi('Sales − expenses', `<span class="${sales - e.summary.total < 0 ? 'bad' : ''}">${inr(sales - e.summary.total)}</span>`)}${kpi('Biggest cost', top ? esc(top.category) : '—')}</div>
      <div class="card" style="margin-bottom:14px"><h2>Add an expense</h2>
        <form id="exForm" class="row"><label>Date<input type="date" id="xD" value="${istToday()}" max="${istToday()}" required></label>
          <label>Category<select id="xC">${e.categories.map(c => `<option>${esc(c)}</option>`).join('')}</select></label>
          <label>Amount ₹<input type="number" id="xA" min="1" step="0.01" placeholder="e.g. 1500" required></label>
          <label>Paid via<select id="xV"><option>UPI</option><option>Cash</option><option>Card</option><option>Bank transfer</option><option>Other</option></select></label>
          <label style="flex:2 1 220px">Note<input id="xN" placeholder="Instagram ads / bubble wrap / Reema salary"></label><button class="btn">Add expense</button></form></div>
      <div class="g g2"><div class="card"><div class="ch"><h2>All expenses · ${e.list.length}</h2></div>
        ${e.list.length ? `<div class="tblwrap"><table class="tbl"><thead><tr><th>Date</th><th>Category</th><th>Note</th><th>Paid via</th><th class="num">Amount</th><th></th></tr></thead><tbody>
        ${e.list.slice(0, EXP.show).map(x => `<tr><td>${dayLabel(x.day)}</td><td><span class="tag">${esc(x.category)}</span></td><td>${esc(x.note || '')}</td><td>${esc(x.paid_via || '')}</td><td class="num">${inr(x.amount, x.amount % 1 ? 2 : 0)}</td><td class="num"><button class="btn ghost sm" data-exdel="${x.id}">Delete</button></td></tr>`).join('')}</tbody></table></div>${e.list.length > EXP.show ? `<p style="text-align:center;margin:12px 0 0"><button class="btn ghost sm" data-act="exmore">Show all ${e.list.length}</button></p>` : ''}` : '<p class="empty">No expenses in these dates. Add your first one above.</p>'}</div>
        <div class="card"><h2>By category</h2>${hbars(e.summary.byCat, r => r.category, r => r.amount, v => inr(v))}
          <p class="muted small" style="margin:12px 0 0">“Stock purchase” and “Courier & shipping” are left out of True profit, because product cost and courier cost are already counted there per order.</p></div></div>`;
    $('#exForm').addEventListener('submit', async ev => { ev.preventDefault(); try { await api('/expenses', { method: 'POST', body: { day: $('#xD').value, category: $('#xC').value, amount: $('#xA').value, paid_via: $('#xV').value, note: $('#xN').value } }); toast('Expense added'); rerender(); } catch (err) { toast(err.message); } });
  },

  /* ---------------- DAILY WHATSAPP REPORT ---------------- */
  async daily() {
    const day = DAILY.day || istToday();
    const [d, w] = await Promise.all([api('/reports/daily?day=' + day), api('/whatsapp')]);
    const html = esc(d.text).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
    const enc = encodeURIComponent(d.text);
    const TPL = 'RIANYA daily report – {{1}}\n\nSales: {{2}} ({{3}} orders, {{4}})\nExpenses: {{5}}\nSales minus expenses: {{6}}\n\nThis month so far\nSales: {{7}}\nExpenses: {{8}}\nSales minus expenses: {{9}}';
    DAILY.text = d.text; DAILY.tpl = TPL;
    $('#main').innerHTML = `<div class="head"><div><p class="k">Analytics</p><h1>Daily report</h1><p class="muted small" style="margin:4px 0 0">Sales and expenses for one day, ready to send on WhatsApp</p></div>
      <div class="acts"><button class="chip ${day === istToday() ? 'on' : ''}" data-day="${istToday()}">Today</button><button class="chip ${day === addD(istToday(), -1) ? 'on' : ''}" data-day="${addD(istToday(), -1)}">Yesterday</button><input type="date" id="dPick" value="${day}" max="${istToday()}" style="width:auto"></div></div>
      <div class="kpis">${kpi(D('total', 'Sales'), inr(d.sales), d.sales, d.prevSales)}${kpi('Orders', int(d.orders))}${kpi('Expenses', inr(d.expenses))}${kpi('Sales − expenses', `<span class="${d.net < 0 ? 'bad' : ''}">${inr(d.net)}</span>`)}${kpi('This month: sales − expenses', inr(d.month.net))}</div>
      <div class="g g11">
        <div class="card"><div class="ch"><h2>Send on WhatsApp</h2><span class="muted small">${esc(d.label)}</span></div>
          <div class="wa-phone"><div class="wa-bar"><img src="logo-light.png" alt=""><span>RIANYA report</span></div><div class="wa-chat"><div class="wa-bubble">${html}<span class="wa-time">${new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })} ✓✓</span></div></div></div>
          <div class="acts" style="margin-top:12px">${w.recipients.map(r => `<a class="btn wa sm" target="_blank" rel="noopener" href="https://wa.me/91${r.phone}?text=${enc}">Send to ${esc(r.name)}</a>`).join('')}</div>
          ${w.recipients.length ? '<p class="muted small" style="margin:10px 0 0">The report can only be sent to the founders listed on the right.</p>' : '<p class="note" style="margin:12px 0 0">Add the founders’ WhatsApp numbers on the right to send this report.</p>'}
          <p class="muted small" style="margin:10px 0 0">Need to add today’s costs first? <a href="#/expenses">Add an expense →</a></p></div>
        <div style="display:grid;gap:14px;align-content:start">
          <div class="card"><div class="ch"><h2>Founders who get the report</h2><span class="muted small">${w.recipients.length} of ${w.max}</span></div>
            <p class="muted small" style="margin:0 0 10px">Only these numbers receive the daily sales &amp; expenses report — on one-tap sending and on automatic sending.</p>
            <form id="waNums" style="display:grid;gap:8px">${Array.from({ length: Math.min(w.max, Math.max(1, w.recipients.length + (FOUND.extra || 0))) }, (_, i) => { const r = w.recipients[i] || {}; return `<div class="row fr"><label>Name<input data-fn="${i}" value="${esc(r.name || '')}" placeholder="Founder name"></label><label>WhatsApp number<input data-fp="${i}" value="${esc(r.phone || '')}" inputmode="numeric" maxlength="14" placeholder="10-digit mobile"></label>${r.phone ? `<button type="button" class="btn ghost sm" data-frm="${i}" style="flex:0 0 auto">Remove</button>` : ''}</div>`; }).join('')}
              <div class="acts">${w.recipients.length + (FOUND.extra || 0) < w.max ? '<button type="button" class="btn ghost sm" data-act="fadd">+ Add founder</button>' : `<span class="muted small">Maximum ${w.max} founders</span>`}<button class="btn sm">Save founders</button></div></form></div>
          <div class="card"><div class="ch"><h2>Send automatically every day</h2><span class="st ${w.auto && w.ready ? 'delivered' : 'pending_payment'}">${w.auto && w.ready ? 'On · ' + esc(w.time) : 'Off'}</span></div>
            <p class="muted small" style="margin:0 0 10px">Uses the official WhatsApp Business API from Meta, so the report reaches you on its own — no phone needed. One-time setup (about 20 minutes, done in Meta Business Manager).</p>
            <details${w.tokenSet ? '' : ' open'}><summary class="small" style="cursor:pointer;font-weight:500">Setup steps</summary>
              <ol class="small" style="padding-left:18px;margin:8px 0;display:grid;gap:4px">
                <li>Go to <b>business.facebook.com</b> → WhatsApp Manager and add a business phone number (a number that is not on the normal WhatsApp app).</li>
                <li>Message templates → Create template → Category <b>Utility</b>, name <b>daily_sales_report</b>, language <b>English</b>. Paste the text below as the body.</li>
                <li>In developers.facebook.com → your app → WhatsApp → API setup, copy the <b>Phone number ID</b>. Create a <b>permanent access token</b> (System user → Generate token with whatsapp_business_messaging).</li>
                <li>Paste both here, switch on, and press “Send test now”.</li></ol>
              <textarea readonly rows="9" class="small" id="tplBox" style="font-family:ui-monospace,monospace">${esc(TPL)}</textarea>
              <button class="btn ghost sm" data-act="copytpl" style="margin-top:6px">Copy template text</button></details>
            <form id="waAuto" style="display:grid;gap:10px;margin-top:12px">
              <div class="row"><label>Phone number ID<input id="wP" value="${esc(w.phoneId)}" placeholder="1234567890"></label><label>Access token<input id="wT" type="password" placeholder="${w.tokenSet ? 'Saved ' + esc(w.tokenHint) + ' — leave empty to keep' : 'Paste token'}" autocomplete="off"></label></div>
              <div class="row"><label>Template name<input id="wTp" value="${esc(w.template)}"></label><label>Language code<input id="wL" value="${esc(w.lang)}"></label><label>Send at (IST)<input id="wTm" type="time" value="${esc(w.time)}"></label></div>
              <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" id="wA" ${w.auto ? 'checked' : ''} style="width:auto"> Send the report automatically every day</label>
              <div class="acts"><button class="btn sm">Save</button><button type="button" class="btn ghost sm" data-act="watest" ${w.ready ? '' : 'disabled'}>Send test now</button></div></form>
            ${w.log.length ? `<div class="tblwrap" style="margin-top:12px"><table class="tbl"><thead><tr><th>Sent</th><th>Report</th><th>To</th><th>Result</th></tr></thead><tbody>${w.log.map(l => `<tr><td>${when(l.at)}</td><td>${dayLabel(l.day)}</td><td>${esc(l.recipient)}</td><td>${l.ok ? '<span class="st delivered">Sent</span>' : `<span class="st rto">Failed</span><div class="muted xs">${esc(l.info)}</div>`}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>
        </div></div>`;
    $('#dPick').addEventListener('change', ev => { DAILY.day = ev.target.value; rerender(); });
    $('#waNums').addEventListener('submit', async ev => { ev.preventDefault();
      const rec = $$('[data-fp]').map(i => ({ name: (document.querySelector(`[data-fn="${i.dataset.fp}"]`) || {}).value || '', phone: i.value })).filter(r => r.name.trim() || r.phone.trim());
      try { await api('/whatsapp', { method: 'POST', body: { recipients: rec } }); FOUND.extra = 0; toast('Founders saved'); rerender(); } catch (err) { toast(err.message); } });
    $('#waAuto').addEventListener('submit', async ev => { ev.preventDefault(); const b = { phoneId: $('#wP').value, template: $('#wTp').value, lang: $('#wL').value, time: $('#wTm').value, auto: $('#wA').checked }; if ($('#wT').value) b.token = $('#wT').value; await api('/whatsapp', { method: 'POST', body: b }); toast('Saved'); rerender(); });
  },
  /* ---------------- MESSAGES / NEWSLETTER / SETTINGS ---------------- */
  async messages() {
    const list = await api('/messages'); badges().catch(() => {});
    $('#main').innerHTML = `<div class="head"><div><p class="k">Customers</p><h1>Messages</h1></div><a class="btn ghost sm" href="/api/admin/export/messages.csv">Export CSV</a></div>
      <div style="display:grid;gap:10px">${list.map(m => `<div class="card" style="${m.handled ? 'opacity:.6' : ''}"><div class="ch"><div><b>${esc(m.name)}</b> · <a href="mailto:${esc(m.email)}">${esc(m.email)}</a>${m.order_ref ? ' · Order ' + esc(m.order_ref) : ''}<div class="muted small">${when(m.at)}</div></div><button class="btn ghost sm" data-msg="${m.id}" data-h="${m.handled ? 0 : 1}">${m.handled ? 'Mark unread' : 'Mark done'}</button></div><p style="white-space:pre-wrap;margin:10px 0 0">${esc(m.message)}</p></div>`).join('') || '<p class="empty">No messages yet.</p>'}</div>`;
  },
  async subs() {
    const list = await api('/subscribers');
    $('#main').innerHTML = `<div class="head"><div><p class="k">The Radiance Edit</p><h1>Newsletter · ${list.length}</h1></div><a class="btn ghost sm" href="/api/admin/export/subscribers.csv">Export CSV</a></div>
      <div class="card tblwrap"><table class="tbl"><thead><tr><th>Email</th><th>Joined</th><th>From</th></tr></thead><tbody>${list.map(s => `<tr><td>${esc(s.email)}</td><td>${when(s.at)}</td><td>${esc(s.source || '')}</td></tr>`).join('') || '<tr><td class="muted">No subscribers yet.</td></tr>'}</tbody></table></div>`;
  },
  async settings() {
    const [me, c] = await Promise.all([api('/me'), api('/reports/settings')]);
    $('#main').innerHTML = `<div class="head"><div><p class="k">Account</p><h1>Settings</h1></div></div>
      <div class="g g11">
      <div class="card"><h2>Business &amp; GST</h2><form id="bzForm" style="display:grid;gap:10px">
        <div class="row"><label>GSTIN<input id="b1" value="${esc(c.gstin)}"></label><label>Home state (for CGST/SGST)<input id="b2" value="${esc(c.home_state)}"></label></div>
        <div class="row"><label>GST rate %<input type="number" id="b3" value="${c.gst_rate}"></label><label>HSN code<input id="b4" value="${esc(c.hsn)}"></label></div>
        <div class="row"><label>Courier cost / order ₹<input type="number" id="b5" value="${c.ship_cost}"></label><label>Gateway fee %<input type="number" step="0.01" id="b6" value="${c.gateway_pct}"></label></div>
        <div class="row"><label>COD handling / order ₹<input type="number" id="b7" value="${c.cod_cost}"></label><label>Extra loss per RTO ₹<input type="number" id="b8" value="${c.rto_cost}"></label></div>
        <button class="btn" style="justify-self:start">Save</button></form></div>
      <div class="card"><p class="muted">Logged in as <b>${esc(me.email)}</b></p><h2 style="margin:10px 0">Change password</h2>
        <form id="pwForm" style="display:grid;gap:12px"><label>Current password<input type="password" id="pO" required></label><label>New password (8+ characters)<input type="password" id="pN" minlength="8" required></label><button class="btn" style="justify-self:start">Update password</button></form></div></div>`;
    $('#bzForm').addEventListener('submit', async e => { e.preventDefault(); await api('/reports/settings', { method: 'POST', body: { gstin: $('#b1').value, home_state: $('#b2').value, gst_rate: $('#b3').value, hsn: $('#b4').value, ship_cost: $('#b5').value, gateway_pct: $('#b6').value, cod_cost: $('#b7').value, rto_cost: $('#b8').value } }); toast('Settings saved'); });
    $('#pwForm').addEventListener('submit', async e => { e.preventDefault(); try { await api('/password', { method: 'POST', body: { oldPassword: $('#pO').value, newPassword: $('#pN').value } }); toast('Password updated'); e.target.reset(); } catch (err) { toast(err.message); } });
  }
};
const ORD = { q: '', pay: '', useRange: false, sel: new Set() };
const CUST = { group: '', q: '', show: 50 };
const DAILY = { day: '', text: '', tpl: '' };
const EXP = { show: 20 };
const FOUND = { extra: 0 };

/* ---------- single report page ---------- */
async function reportPage(id) {
  const t = await api(`/reports/run/${encodeURIComponent(id)}?${rq()}`);
  const ch = t.chart;
  let chart = '';
  if (ch && t.rows.length) {
    const yc = t.columns.find(c => c.key === ch.y) || {};
    const money = /inr/.test(yc.type || '');
    if (ch.type === 'line') chart = lineChart('cRep', t.rows.map(r => ({ label: dayLabel(r[ch.x], /^\d{4}-\d{2}$/.test(r[ch.x]) ? 'month' : 'day'), v: r[ch.y] || 0 })), null, { money, curLabel: yc.label });
    else chart = hbars(t.rows.filter(r => r[ch.y] != null).slice(0, 10), r => String(r[ch.x]).replace('RIANYA ', ''), r => Math.max(0, r[ch.y] || 0), v => FMT[yc.type || 'num'](v));
  }
  const sumCols = t.columns.filter(c => ['int', 'inr', 'inr2'].includes(c.type) && !/percent|aov|rate|perDay|daysCover|days|roi/i.test(c.key)).map(c => c.key);
  const showSum = t.rows.length > 1 && sumCols.length && !['sales-breakdown', 'profit'].includes(id);
  $('#main').innerHTML = `<div class="head"><div><p class="k"><a href="#/reports">Reports</a> / ${esc(t.cat)}</p><h1>${esc(t.name)}</h1><p class="muted small" style="margin:4px 0 0">${esc(t.q)}</p></div>
    <div class="acts"><a class="btn sm" href="/api/admin/reports/run/${esc(id)}.csv?${rq()}">Export CSV</a><button class="btn ghost sm" data-act="print">Print</button></div></div>
    ${t.noDate ? '' : filterBar()}
    ${t.note ? `<p class="note bad" style="margin:0 0 14px">${esc(t.note)}</p>` : ''}
    ${chart ? `<div class="card" style="margin-bottom:14px">${chart}</div>` : ''}
    <div class="card">${table(t.columns, t.rows, showSum ? { sum: sumBy(t.rows, sumCols) } : {})}<p class="muted xs" style="margin:8px 0 0">${t.rows.length} rows</p></div>`;
}

/* ---------- order detail ---------- */
async function openOrder(id) {
  const o = await api('/orders/' + encodeURIComponent(id));
  const first = o.customer_name.split(' ')[0];
  const waMsg = o.pay_method === 'cod' && o.status === 'confirmed'
    ? `Hi ${first}, thank you for your RIANYA order ${o.id} (${inr(o.total)}, Cash on Delivery). Please reply YES to confirm and we will ship it today.`
    : `Hi ${first}, this is RIANYA about your order ${o.id}.${o.awb ? ` Tracking (${o.courier || 'courier'}): ${o.awb}` : ''}${o.tracking && o.tracking.url ? ' ' + o.tracking.url : ''}`;
  const couriers = await api('/couriers').catch(() => []);
  const EMK = { confirmation: 'Order confirmation', dispatch: 'Dispatch (on its way)' };
  $('#modalIn').innerHTML = `<div class="ch"><h2>Order ${esc(o.id)} <span class="st ${o.status}">${ST[o.status]}</span></h2><button class="btn ghost sm" data-close>Close</button></div>
    <div class="g g11" style="margin:0"><div><b>${esc(o.customer_name)}</b><br><a href="tel:${esc(o.customer_phone)}">${esc(o.customer_phone)}</a>${o.customer_email ? ' · ' + esc(o.customer_email) : ''}<br>${esc(o.address)}<br>${esc(o.city)} – ${esc(o.pincode)}${o.state ? ' · ' + esc(o.state) : ''}
      <p><a class="btn wa sm" target="_blank" rel="noopener" href="https://wa.me/91${esc(o.customer_phone)}?text=${encodeURIComponent(waMsg)}">${o.pay_method === 'cod' && o.status === 'confirmed' ? 'Confirm COD on WhatsApp' : 'WhatsApp customer'}</a></p></div>
    <div><table class="wf">${o.items.map(i => `<tr><td>${esc(i.name)} ×${i.q}</td><td class="num">${inr(i.price * i.q)}</td></tr>`).join('')}
      <tr><td>Subtotal</td><td class="num">${inr(o.subtotal)}</td></tr>${o.discount ? `<tr><td>Code ${esc(o.coupon)}</td><td class="num">−${inr(o.discount, 2)}</td></tr>` : ''}${o.prepaid_discount ? `<tr><td>Prepaid saving</td><td class="num">−${inr(o.prepaid_discount, 2)}</td></tr>` : ''}<tr><td>Shipping${o.pay_method === 'cod' ? ' / COD fee' : ''}</td><td class="num">${o.shipping ? inr(o.shipping) : 'Free'}</td></tr><tr class="tot"><td>Total · ${PAY[o.pay_method]}</td><td class="num">${inr(o.total)}</td></tr></table>
      <p class="muted small">Payment: ${esc(o.payment_status)}${o.cf_payment_id ? ' · Cashfree ID ' + esc(o.cf_payment_id) : ''}</p></div></div>
    ${['confirmed', 'packed'].includes(o.status) && o.book ? `<div class="card" style="padding:14px 16px;background:#FBFAF7"><h3 style="margin:0 0 8px">Delhivery booking</h3>
      ${o.awb && /delhivery/i.test(o.courier || '') ? `<p style="margin:0 0 10px">Booked · AWB <b>${esc(o.awb)}</b></p>${boxFields(o.book.dims)}<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-dlvlabel="${esc(o.id)}">Download label</button><button class="btn ghost sm" data-dlvbox="${esc(o.id)}">Update box size</button><button class="btn ghost sm" data-dlvcancel="${esc(o.id)}">Cancel booking</button></div>`
      : o.awb ? `<p class="muted small" style="margin:0">This order already has an AWB with ${esc(o.courier || 'another courier')}.</p>`
      : !o.book.token ? `<p class="muted small" style="margin:0">Delhivery is not connected yet. <a href="#/courier">Connect Delhivery</a>.</p>`
      : !o.book.pickup ? `<p class="muted small" style="margin:0">Add your Delhivery pickup location name once, then you can book from here. <a href="#/courier">Open booking settings</a>.</p>`
      : `<p class="muted small" style="margin:0 0 10px">${o.book.cod ? `<b>Cash on Delivery</b> · Delhivery collects <b>${inr(o.book.amount)}</b>` : '<b>Prepaid</b> · nothing to collect'} · ${esc(o.book.mode)} · pickup from “${esc(o.book.pickup)}”</p>${boxFields(o.book.dims)}
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-dlvbook="${esc(o.id)}" data-amt="${o.book.cod ? inr(o.book.amount) : ''}">Book with Delhivery</button><button class="btn ghost sm" data-dlvpin="${esc(o.pincode)}">Check pincode</button></div>`}</div>` : ''}
    <form id="oForm" style="display:grid;gap:12px"><div class="row"><label>Status<select id="oS">${Object.entries(ST).map(([k, v]) => `<option value="${k}" ${o.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label>Courier<input id="oC" list="courierDL" value="${esc(o.courier || '')}" placeholder="Choose or type"><datalist id="courierDL">${couriers.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label><label>AWB / tracking no.<input id="oA" value="${esc(o.awb || '')}"></label></div>
      <label>Exact tracking link (optional)<input id="oT" value="${esc(o.tracking_url || '')}" placeholder="https://… (for example from your Shiprocket panel)"></label>
      <p class="muted small" id="oShipHint" style="margin:-4px 0 0">${o.customer_email ? 'When you mark this order <b>Shipped</b>, the customer gets the dispatch email with the courier and tracking number, so add them first.' : 'This customer gave no email address, so no emails are sent. Use WhatsApp instead.'}</p>
      <label>Note on customer timeline (optional)<input id="oE" placeholder="Shipped via Delhivery"></label><label>Private note<textarea id="oN" rows="2">${esc(o.admin_note || '')}</textarea></label>
      <button class="btn" style="justify-self:start">Save changes</button></form>
    ${/delhivery/i.test(o.courier || '') && o.awb ? `<div class="card" style="padding:14px 16px;background:#FBFAF7"><h3 style="margin:0 0 8px">Delhivery live tracking</h3>
      ${!o.liveReady ? `<p class="muted small" style="margin:0">Not connected yet. <a href="#/courier">Connect Delhivery</a>.</p>` : `
      ${o.live ? (o.live.error ? `<p class="muted small" style="margin:0 0 10px">${esc(o.live.error)}</p>` : `<p style="margin:0 0 6px"><b>${esc(o.live.label)}</b>${o.live.location ? ' · ' + esc(o.live.location) : ''}${o.live.at ? ` <span class="muted small">· ${esc(String(o.live.at).replace('T', ' ').slice(0, 16))}</span>` : ''}</p>${o.live.scans.length ? `<ul class="timeline" style="margin:0 0 10px">${o.live.scans.map(x => `<li><b>${esc(x.scan)}</b> · <span class="muted small">${esc(x.loc)} · ${esc(String(x.at).replace('T', ' ').slice(0, 16))}</span>${x.note ? '<br><span class="small">' + esc(x.note) + '</span>' : ''}</li>`).join('')}</ul>` : ''}`) : '<p class="muted small" style="margin:0 0 10px">Not checked yet.</p>'}
      <p class="muted xs" style="margin:0 0 8px">The order status updates by itself every 30 minutes.${o.live && o.live.checkedAt ? ' Last checked ' + new Date(o.live.checkedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) + '.' : ''}</p>
      <button class="btn ghost sm" data-dlvsync="${esc(o.id)}">Check Delhivery now</button>`}</div>` : ''}
    ${o.invoice ? `<div class="card" style="padding:14px 16px;background:#FBFAF7;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap"><div><h3 style="margin:0 0 2px">GST invoice</h3><p class="muted small" style="margin:0">${esc(o.invoice)} · ${o.pay_method === 'cod' ? 'Cash on Delivery' : 'Paid in advance'} · sent with the order confirmation email</p></div><a class="btn sm" href="/api/admin/orders/${encodeURIComponent(o.id)}/invoice" target="_blank" rel="noopener">Download invoice</a></div>` : ''}
    <div class="card" style="padding:14px 16px;background:#FBFAF7"><h3 style="margin:0 0 8px">Customer emails</h3>
      ${!o.customer_email ? '<p class="muted small" style="margin:0">No email address on this order.</p>' : !o.emailReady ? `<p class="muted small" style="margin:0">Email sending is not set up yet. <a href="#/emails">Set it up</a>.</p>` : `
      ${o.emails.length ? `<ul class="timeline" style="margin:0 0 10px">${o.emails.map(m => `<li><b>${EMK[m.kind] || esc(m.kind)}</b> · <span class="muted small">${when(m.at)} · ${m.status === 'sent' ? 'sent to ' + esc(m.to_addr) : esc(m.status) + (m.error ? ': ' + esc(m.error) : '')}</span></li>`).join('')}</ul>` : '<p class="muted small" style="margin:0 0 10px">No email sent yet.</p>'}
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn ghost sm" data-oemail="confirmation" data-oid2="${esc(o.id)}">Send order confirmation</button><button class="btn ghost sm" data-oemail="dispatch" data-oid2="${esc(o.id)}">Send dispatch email</button></div>`}</div>
    <div><h3 style="margin-bottom:8px">Timeline</h3><ul class="timeline">${o.events.map(e => `<li><b>${ST[e.status] || esc(e.status)}</b> · <span class="muted small">${when(e.at)}</span>${e.note ? '<br>' + esc(e.note) : ''}</li>`).join('')}</ul></div>`;
  $('#modal').hidden = false;
  $('#oForm').addEventListener('submit', async e => {
    e.preventDefault();
    const s = $('#oS').value;
    if (['cancelled', 'returned', 'rto'].includes(s) && s !== o.status && !confirm('Mark this order “' + ST[s] + '”? Its stock will be added back.')) return;
    if (s === 'shipped' && s !== o.status && o.customer_email && o.emailReady && !$('#oA').value.trim() && !confirm('No tracking number yet. The dispatch email will go without tracking details. Continue?')) return;
    try { await api('/orders/' + encodeURIComponent(o.id), { method: 'PATCH', body: { status: s, courier: $('#oC').value, awb: $('#oA').value, tracking_url: $('#oT').value, admin_note: $('#oN').value, event_note: $('#oE').value } }); toast(s === 'shipped' && s !== o.status && o.customer_email && o.emailReady ? 'Order updated · dispatch email sent' : 'Order updated'); $('#modal').hidden = true; rerender(); } catch (err) { toast(err.message); }
  });
}

/* ---------- events ---------- */
$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault(); $('#lErr').hidden = true;
  try { const r = await api('/login', { method: 'POST', body: { email: $('#lEmail').value, password: $('#lPass').value } }); ROLE = (r && r.role) || 'owner'; if (ROLE !== 'owner') location.hash = '#/live'; showApp(); }
  catch (err) { $('#lErr').textContent = err.message; $('#lErr').hidden = false; }
});
$('#logout').addEventListener('click', async () => { await api('/logout', { method: 'POST' }).catch(() => {}); showLogin(); });
$('#menuBtn').addEventListener('click', openMenu);
$('#scrim').addEventListener('click', closeMenu);
window.addEventListener('hashchange', route);
document.addEventListener('mousemove', e => {
  if (e.target.closest && e.target.closest('[data-chart]')) chartHover(e);
  else $$('.ctip').forEach(t => { t.hidden = true; });
  const d = e.target.closest && e.target.closest('[data-def]'); const tip = $('#tip');
  if (d && DEF[d.dataset.def]) { tip.textContent = DEF[d.dataset.def]; tip.hidden = false; tip.style.left = Math.min(e.clientX + 12, innerWidth - 290) + 'px'; tip.style.top = (e.clientY + 16) + 'px'; } else tip.hidden = true;
});
document.addEventListener('change', e => {
  const s = e.target.closest('[data-sel]');
  if (s) { s.checked ? ORD.sel.add(s.dataset.sel) : ORD.sel.delete(s.dataset.sel); s.closest('tr').classList.toggle('sel', s.checked); updateBulk(); return; }
  if (e.target.id === 'selAll') { $$('[data-sel]').forEach(c => { c.checked = e.target.checked; c.checked ? ORD.sel.add(c.dataset.sel) : ORD.sel.delete(c.dataset.sel); c.closest('tr').classList.toggle('sel', c.checked); }); updateBulk(); }
});
function updateBulk() { const b = $('#bulk'); if (!b) return; b.hidden = !ORD.sel.size; $('#bulkN').textContent = ORD.sel.size + ' selected'; }
document.addEventListener('click', async e => {
  const t = e.target;
  if (t.closest('[data-close]') || t === $('#modal')) { $('#modal').hidden = true; return; }
  if (!t.closest('#pop') && !t.closest('[data-act="range"],[data-act="cmp"]')) closePop();
  const act = t.closest('[data-act]');
  if (act) {
    const a = act.dataset.act;
    if (a === 'range') return openRange(act);
    if (a === 'cmp') return openCmp(act);
    if (a === 'rclose') return closePop();
    if (a === 'rapply') { const f = $('#rF').value, to = $('#rT').value; if (f && to) { R = { p: 'custom', from: f <= to ? f : to, to: f <= to ? to : f, cmp: R.cmp }; saveR(); closePop(); rerender(); } return; }
    if (a === 'print') return window.print();
    if (a === 'clearsel') { ORD.sel.clear(); rerender(); return; }
    if (a === 'ordrange') { ORD.useRange = !ORD.useRange; rerender(); return; }
    if (a === 'more') { CUST.show += 100; rerender(); return; }
    if (a === 'exmore') { EXP.show = 100000; rerender(); return; }
    if (a === 'fadd') { FOUND.extra = (FOUND.extra || 0) + 1; rerender(); return; }
    if (a === 'copytpl') { try { await navigator.clipboard.writeText(DAILY.tpl); toast('Copied'); } catch (err) { toast('Select the text and copy it'); } return; }
    if (a === 'watest') { act.disabled = true; try { const r = await api('/whatsapp/send', { method: 'POST', body: { day: DAILY.day || istToday() } }); const ok = r.results.filter(x => x.ok).length; toast(ok === r.results.length ? 'Report sent on WhatsApp' : `Sent ${ok} of ${r.results.length} — see the log`); } catch (err) { toast(err.message); } rerender(); return; }
  }
  const fr = t.closest('[data-frm]'); if (fr) { if (!confirm('Remove this founder from the report?')) return; const w = await api('/whatsapp'); const rec = w.recipients.filter((_, i) => i !== +fr.dataset.frm); try { await api('/whatsapp', { method: 'POST', body: { recipients: rec } }); toast('Removed'); rerender(); } catch (err) { toast(err.message); } return; }
  const dd = t.closest('[data-day]'); if (dd) { DAILY.day = dd.dataset.day; rerender(); return; }
  const xd = t.closest('[data-exdel]'); if (xd) { if (!confirm('Delete this expense?')) return; await api('/expenses/' + xd.dataset.exdel, { method: 'DELETE' }); toast('Deleted'); rerender(); return; }
  const pre = t.closest('[data-pre]'); if (pre) { R = { p: pre.dataset.pre, cmp: R.cmp }; saveR(); closePop(); rerender(); return; }
  const cm = t.closest('[data-cmp]'); if (cm) { R.cmp = cm.dataset.cmp; saveR(); closePop(); rerender(); return; }
  if (t.closest('[data-sel]') || t.id === 'selAll') return;
  const py = t.closest('[data-pay]'); if (py) { ORD.pay = py.dataset.pay; rerender(); return; }
  const bk = t.closest('[data-bulk]');
  if (bk) {
    const st = bk.dataset.bulk, ids = [...ORD.sel];
    if (['cancelled', 'rto'].includes(st) && !confirm(`Mark ${ids.length} order(s) “${ST[st]}”? Stock will be added back.`)) return;
    try { const r = await api('/orders/bulk', { method: 'POST', body: { ids, status: st } }); toast(`${r.updated} order(s) updated`); ORD.sel.clear(); rerender(); } catch (err) { toast(err.message); }
    return;
  }
  const gp = t.closest('[data-grp]'); if (gp) { CUST.show = 50; CUST.group = gp.dataset.grp === CUST.group ? '' : gp.dataset.grp; rerender(); return; }
  const tr = t.closest('[data-oid]'); if (tr && !t.closest('a,button,input')) { openOrder(tr.dataset.oid).catch(err => toast(err.message)); return; }
  const sv = t.closest('[data-save]'); if (sv) { const id = sv.dataset.save; const g = k => document.getElementById(k + '-' + id); try { await api('/products/' + id, { method: 'PATCH', body: { price: g('pr').value, mrp: g('mr').value, active: g('ac').value === '1', ...(g('ro') ? { reorder_level: g('ro').value } : {}), ...(g('co') ? { cost: g('co').value } : {}) } }); toast('Saved'); rerender(); } catch (err) { toast(err.message); } return; }
  const ct = t.closest('[data-cptog]'); if (ct) { try { await api('/coupons', { method: 'POST', body: { code: ct.dataset.cptog, percent: ct.dataset.p, active: ct.dataset.a !== '1', expires_at: ct.dataset.e || null, note: ct.dataset.n } }); rerender(); } catch (err) { toast(err.message); } return; }
  const cd = t.closest('[data-cpdel]'); if (cd) { if (!confirm('Delete code ' + cd.dataset.cpdel + '?')) return; await api('/coupons/' + encodeURIComponent(cd.dataset.cpdel), { method: 'DELETE' }); rerender(); return; }
  const mg = t.closest('[data-msg]'); if (mg) { await api('/messages/' + mg.dataset.msg, { method: 'PATCH', body: { handled: mg.dataset.h === '1' } }); rerender(); }
});


/* =====================================================================
   WEBSITE CONTENT · edit text, photos and lists on the website
   ===================================================================== */
const CSCH = window.RIANYA_CONTENT_SCHEMA || { groups: [] };
const CFIELD = {}; CSCH.groups.forEach(g => g.fields.forEach(f => { CFIELD[f.k] = f; }));
const CMS = { saved: {}, draft: {}, meta: {}, history: [], media: [], open: {}, loaded: false, pick: null };
const CSECT = [
  ['Header & home page', g => g.id === 'header' || g.id === 'popup' || g.id.startsWith('home-')],
  ['Products & sets', g => g.id.startsWith('p-') || g.id === 'sets' || g.id === 'shop'],
  ['Pages', g => ['story', 'philosophy', 'philosophy2', 'ingredients', 'skinedit', 'journal', 'faq', 'contact', 'track', 'policies', 'pages'].includes(g.id)],
  ['Footer', g => g.id === 'footer']
];
const CVIEW = { header: '#home', 'home-hero': '#home', 'home-trust': '#home', 'home-ess': '#home', 'home-build': '#home', 'home-skinedit': '#home', 'home-philo': '#home', 'home-form': '#home', 'home-approach': '#home', 'home-reviews': '#home', 'home-ugc': '#home', 'home-edit': '#home', 'home-news': '#home',
  'p-cleanser': '#p-cleanser', 'p-serum': '#p-serum', 'p-cream': '#p-cream', sets: '#sets', shop: '#shop', ingredients: '#ingredients', skinedit: '#skin-edit', philosophy: '#philosophy', journal: '#journal', faq: '#care', contact: '#contact', footer: '#home', pages: '#home', story: '#story', philosophy2: '#philosophy', policies: '#shipping-policy', track: '#track' };
const cDef = k => (CFIELD[k] ? CFIELD[k].d : '');
const cCur = k => (k in CMS.draft ? CMS.draft[k] : k in CMS.saved ? CMS.saved[k] : JSON.parse(JSON.stringify(cDef(k))));
const cEdited = k => JSON.stringify(cCur(k)) !== JSON.stringify(cDef(k));
const cDirty = () => Object.keys(CMS.draft).filter(k => JSON.stringify(CMS.draft[k]) !== JSON.stringify(k in CMS.saved ? CMS.saved[k] : cDef(k)));
const BUILTIN_IMGS = [...new Set(JSON.stringify(CSCH).match(/assets\/img\/[a-f0-9]{10}\.jpg/g) || [])];
const imgSrc = s => (s ? (s[0] === '/' ? s : '/' + s) : '');
function cSet(k, v) { CMS.draft[k] = v; cBar(); const f = document.querySelector(`[data-cf="${CSS.escape(k)}"]`); if (f) f.classList.toggle('edited', cEdited(k)); }

function cInput(f, v, path) {
  const id = 'cf_' + path.replace(/[^a-z0-9]/gi, '_');
  if (f.t === 'text' || f.t === 'url') return `<input id="${id}" data-cin="${esc(path)}" value="${esc(v)}" maxlength="${f.max || (f.t === 'url' ? 400 : 200)}" ${f.t === 'url' ? 'placeholder="https://"' : ''}>`;
  if (f.t === 'area') return `<textarea id="${id}" data-cin="${esc(path)}" rows="${Math.min(14, Math.max(2, Math.ceil(String(v || '').length / 80) + String(v || '').split('\n').length))}" maxlength="${f.max || 4000}">${esc(v)}</textarea>`;
  if (f.t === 'select') return `<select id="${id}" data-cin="${esc(path)}"><option value="">Choose…</option>${(f.o || []).map(o => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  if (f.t === 'bool') return `<label class="ctog"><input type="checkbox" data-cin="${esc(path)}" ${v ? 'checked' : ''}><span></span>${v ? 'Shown' : 'Hidden'}</label>`;
  if (f.t === 'img') return `<div class="cimg">${v ? `<img src="${esc(imgSrc(v))}" alt="">` : '<div class="ph">No photo</div>'}<div><button class="btn ghost sm" data-cpick="${esc(path)}">${v ? 'Change photo' : 'Choose photo'}</button>${v && !f.req ? `<button class="link" data-cclear="${esc(path)}">Remove</button>` : ''}</div></div>`;
  if (f.t === 'lines') return `<textarea data-cin="${esc(path)}" data-lines="1" rows="${Math.max(3, (v || []).length + 1)}">${esc((v || []).join('\n'))}</textarea><span class="muted small">One item per line.</span>`;
  return '';
}
function cGet(path) {
  const [k, i, c] = path.split('|');
  const v = cCur(k);
  return i === undefined ? v : c === undefined ? v[+i] : (v[+i] || {})[c];
}
function cPut(path, val) {
  const [k, i, c] = path.split('|');
  if (i === undefined) return cSet(k, val);
  const v = JSON.parse(JSON.stringify(cCur(k)));
  if (c === undefined) v[+i] = val; else { v[+i] = v[+i] || {}; v[+i][c] = val; }
  cSet(k, v);
}
function cField(f) {
  const v = cCur(f.k), ed = cEdited(f.k);
  let body;
  if (f.t === 'imgs') {
    body = `<div class="cimgs">${(v || []).map((s, i) => `<figure><img src="${esc(imgSrc(s))}" alt=""><figcaption>${i === 0 ? '<b>Main</b>' : ''}<span><button title="Move left" data-cmv="${esc(f.k)}|${i}|-1" ${i ? '' : 'disabled'}>←</button><button title="Move right" data-cmv="${esc(f.k)}|${i}|1" ${i < v.length - 1 ? '' : 'disabled'}>→</button><button title="Replace" data-cpick="${esc(f.k)}|${i}">✎</button><button title="Remove" data-crm="${esc(f.k)}|${i}">×</button></span></figcaption></figure>`).join('')}
      ${(v || []).length < (f.max || 8) ? `<button class="cadd" data-cpick="${esc(f.k)}|${(v || []).length}">+ Add photo</button>` : ''}</div>`;
  } else if (f.t === 'rows') {
    const rows = v || [];
    body = `<div class="crows">${rows.map((r, i) => {
      const key = f.k + '|' + i, open = CMS.open[key];
      const title = r[f.cols[0].k] || r[f.cols[1] ? f.cols[1].k : f.cols[0].k] || `Item ${i + 1}`;
      return `<div class="crow ${open ? 'open' : ''}"><div class="crh"><button class="crt" data-copen="${esc(key)}"><span class="n">${i + 1}</span>${esc(String(title).slice(0, 80))}${f.cols[1] && r[f.cols[1].k] && f.cols[0].t !== 'img' ? `<small>${esc(String(r[f.cols[1].k]).slice(0, 60))}</small>` : ''}</button>
        <span class="cra"><button title="Move up" data-crmv="${esc(f.k)}|${i}|-1" ${i ? '' : 'disabled'}>↑</button><button title="Move down" data-crmv="${esc(f.k)}|${i}|1" ${i < rows.length - 1 ? '' : 'disabled'}>↓</button><button title="Delete" data-crdel="${esc(f.k)}|${i}">Delete</button></span></div>
        ${open ? `<div class="crb">${f.cols.map(c => `<label>${esc(c.l)}${cInput({ t: c.t || 'text', max: c.max, o: c.o }, r[c.k] == null ? (c.t === 'bool' ? false : '') : r[c.k], `${f.k}|${i}|${c.k}`)}</label>`).join('')}</div>` : ''}</div>`;
    }).join('')}
      ${rows.length < (f.max || 40) ? `<button class="cadd" data-cradd="${esc(f.k)}">+ Add item</button>` : `<span class="muted small">Maximum ${f.max} items.</span>`}</div>`;
  } else body = cInput(f, v, f.k);
  return `<div class="cfield ${ed ? 'edited' : ''}" data-cf="${esc(f.k)}"><div class="cfl"><label for="cf_${f.k.replace(/[^a-z0-9]/gi, '_')}">${esc(f.label)}</label><span class="cfm"><em>Changed</em>${ed ? `<button class="link" data-creset="${esc(f.k)}">Back to original</button>` : ''}</span></div>${f.help ? `<p class="muted small">${esc(f.help)}</p>` : ''}${body}</div>`;
}
function cBar() {
  const n = cDirty().length, b = $('#cBar'); if (!b) return;
  b.classList.toggle('dirty', !!n);
  b.querySelector('b').textContent = n ? `${n} unsaved change${n === 1 ? '' : 's'}` : 'All changes saved';
  b.querySelector('.muted').textContent = n ? 'Not on the website yet.' : 'Edit any field, then click Save & publish.';
  b.querySelector('[data-cdiscard]').hidden = !n;
  $$('[data-csave]').forEach(x => { x.disabled = !n; });
}
function cRenderGroup() {
  const g = CSCH.groups.find(x => x.id === CMS.g) || CSCH.groups[0]; if (!g) return;
  const box = $('#cGroup'); if (!box) return;
  const y = window.scrollY;
  box.innerHTML = `<div class="ch"><div><p class="k" style="margin:0 0 4px">Website content</p><h2 style="margin:0">${esc(g.title)}</h2>${g.note ? `<p class="muted small" style="margin:6px 0 0">${esc(g.note)}</p>` : ''}</div><span class="acts"><a class="btn ghost sm" href="/${CVIEW[g.id] || ''}" target="_blank" rel="noopener">View on website ↗</a><button class="btn sm" data-csave ${cDirty().length ? '' : 'disabled'}>Save &amp; publish</button></span></div>
    ${g.fields.map(cField).join('')}`;
  $$('#cNav a').forEach(a => a.classList.toggle('on', a.dataset.cg === g.id));
  window.scrollTo(0, y);
}
function cHistory() {
  return CMS.history.length ? `<ul class="chist">${CMS.history.slice(0, 15).map(h => `<li><span><b>${esc(h.label)}</b><small>${esc(h.group)} · ${when(h.at)}${h.now_default ? ' · back to original' : ''}</small></span><button class="link" data-cundo="${h.id}">Undo</button></li>`).join('')}</ul>` : '<p class="muted small">No changes yet.</p>';
}
VIEWS.content = async function () {
  if (!CSCH.groups.length) { $('#main').innerHTML = '<p class="err">Could not load the website content list. Refresh the page.</p>'; return; }
  const d = await api('/content'); CMS.saved = d.values; CMS.history = d.history; CMS.media = d.media; CMS.loaded = true;
  CMS.g = sub && CSCH.groups.some(g => g.id === sub) ? sub : (CMS.g || CSCH.groups[0].id);
  const count = gr => gr.fields.filter(f => f.k in CMS.saved).length;
  $('#main').innerHTML = `<div class="head"><div><p class="k">Store</p><h1>Website content</h1><p class="muted" style="margin:6px 0 0">Change text, photos, FAQs and pages. Click <b>Save &amp; publish</b> and the website updates for everyone.</p></div>
      <div class="acts"><a class="btn ghost sm" href="/" target="_blank" rel="noopener">Open website ↗</a></div></div>
    <div class="cms">
      <nav class="card cnav" id="cNav">${CSECT.map(([t, fn]) => `<p class="navk">${t}</p>${CSCH.groups.filter(fn).map(g => `<a href="#/content/${g.id}" data-cg="${g.id}">${esc(g.title.replace(/^Home · |^Product · /, ''))}${count(g) ? `<span class="nb ok">${count(g)}</span>` : ''}</a>`).join('')}`).join('')}
        <p class="navk">Recent changes</p><div id="cHist">${cHistory()}</div></nav>
      <section class="card cgroup" id="cGroup"></section>
    </div>
    <div class="cbar" id="cBar"><b></b><span class="muted small"></span><button class="btn ghost sm" data-cdiscard>Discard</button><button class="btn sm" data-csave>Save &amp; publish</button></div>`;
  cRenderGroup(); cBar();
};

/* photo picker */
function cResize(file) {
  return new Promise((ok, bad) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return bad(new Error('Please choose a JPG, PNG or WEBP photo.'));
    if (file.size > 25 * 1024 * 1024) return bad(new Error('Photo is too large (max 25 MB).'));
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      const M = 1800, s = Math.min(1, M / Math.max(im.width, im.height)), c = document.createElement('canvas');
      c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', .86));
    };
    im.onerror = () => { URL.revokeObjectURL(url); bad(new Error('Could not read this photo.')); };
    im.src = url;
  });
}
function cPicker(path) {
  CMS.pick = path;
  const all = [...CMS.media, ...BUILTIN_IMGS];
  $('#modalIn').innerHTML = `<div class="ch"><h2>Choose a photo</h2><button class="btn ghost sm" data-close>Close</button></div>
    <label class="cup"><input type="file" accept="image/jpeg,image/png,image/webp" id="cUpload" hidden><span class="btn">Upload from phone or computer</span><span class="muted small">JPG, PNG or WEBP. Large photos are resized automatically.</span></label>
    <p class="muted small" style="margin:14px 0 8px">Or pick one already on the website:</p>
    <div class="cgal">${all.map(s => `<button data-cuse="${esc(s)}" title="Use this photo"><img src="${esc(imgSrc(s))}" alt="" loading="lazy"></button>`).join('')}</div>`;
  $('#modal').hidden = false;
  $('#cUpload').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const lab = $('.cup .btn'); lab.textContent = 'Uploading…';
    try { const data = await cResize(f); const r = await api('/content/upload', { method: 'POST', body: { data } }); CMS.media = r.media; cUse(r.src); toast('Photo uploaded'); }
    catch (err) { if (err.message !== 'login') toast(err.message); lab.textContent = 'Upload from phone or computer'; }
  };
}
function cUse(src) {
  const path = CMS.pick; if (!path) return;
  const [k, i] = path.split('|'), f = CFIELD[k];
  if (f && f.t === 'imgs') { const v = [...(cCur(k) || [])]; v[+i] = src; cSet(k, v.filter(Boolean)); }
  else cPut(path, src);
  $('#modal').hidden = true; CMS.pick = null; cRenderGroup();
}

document.addEventListener('input', e => {
  const el = e.target.closest('[data-cin]'); if (!el) return;
  let v = el.type === 'checkbox' ? el.checked : el.value;
  if (el.dataset.lines) v = String(v).split('\n').map(s => s.trim()).filter(Boolean);
  cPut(el.dataset.cin, v);
  if (el.type === 'checkbox') { const l = el.closest('.ctog'); if (l) l.lastChild.textContent = el.checked ? 'Shown' : 'Hidden'; }
  const row = el.closest('.crow'); if (row && el.closest('label') && el.closest('.crb')) { const first = row.querySelector('.crb label input, .crb label textarea'); if (first === el) { const t = row.querySelector('.crt'); if (t) t.childNodes[1].textContent = el.value.slice(0, 80) || 'Item'; } }
});
document.addEventListener('click', async e => {
  const t = e.target;
  const q = s => t.closest(s);
  let el;
  if ((el = q('[data-cg]')) && CMS.loaded) { e.preventDefault(); CMS.g = el.dataset.cg; history.replaceState(null, '', '#/content/' + CMS.g); cRenderGroup(); if (innerWidth < 900) $('#cGroup').scrollIntoView({ behavior: 'smooth' }); return; }
  if ((el = q('[data-cpick]'))) { e.preventDefault(); cPicker(el.dataset.cpick); return; }
  if ((el = q('[data-cuse]'))) { cUse(el.dataset.cuse); return; }
  if ((el = q('[data-cclear]'))) { cPut(el.dataset.cclear, ''); cRenderGroup(); return; }
  if ((el = q('[data-creset]'))) { const k = el.dataset.creset; CMS.draft[k] = JSON.parse(JSON.stringify(cDef(k))); cRenderGroup(); cBar(); return; }
  if ((el = q('[data-cmv]'))) { const [k, i, d] = el.dataset.cmv.split('|'); const v = [...cCur(k)], j = +i + +d; [v[+i], v[j]] = [v[j], v[+i]]; cSet(k, v); cRenderGroup(); return; }
  if ((el = q('[data-crm]'))) { const [k, i] = el.dataset.crm.split('|'); const v = [...cCur(k)]; v.splice(+i, 1); cSet(k, v); cRenderGroup(); return; }
  if ((el = q('[data-copen]'))) { const k = el.dataset.copen; CMS.open[k] = !CMS.open[k]; cRenderGroup(); return; }
  if ((el = q('[data-crmv]'))) { const [k, i, d] = el.dataset.crmv.split('|'); const v = JSON.parse(JSON.stringify(cCur(k))), j = +i + +d; [v[+i], v[j]] = [v[j], v[+i]]; const oi = CMS.open[k + '|' + i], oj = CMS.open[k + '|' + j]; CMS.open[k + '|' + i] = oj; CMS.open[k + '|' + j] = oi; cSet(k, v); cRenderGroup(); return; }
  if ((el = q('[data-crdel]'))) { const [k, i] = el.dataset.crdel.split('|'); if (!confirm('Delete this item?')) return; const v = JSON.parse(JSON.stringify(cCur(k))); v.splice(+i, 1); Object.keys(CMS.open).forEach(x => { if (x.startsWith(k + '|')) delete CMS.open[x]; }); cSet(k, v); cRenderGroup(); return; }
  if ((el = q('[data-cradd]'))) { const k = el.dataset.cradd, f = CFIELD[k]; const v = JSON.parse(JSON.stringify(cCur(k) || [])); v.push(Object.fromEntries(f.cols.map(c => [c.k, c.t === 'bool' ? false : '']))); CMS.open[k + '|' + (v.length - 1)] = true; cSet(k, v); cRenderGroup(); return; }
  if (q('[data-cdiscard]')) { if (!confirm('Discard all unsaved changes?')) return; CMS.draft = {}; cRenderGroup(); cBar(); return; }
  if ((el = q('[data-csave]')) && !el.disabled) {
    const keys = cDirty(); if (!keys.length) return;
    el.disabled = true; el.textContent = 'Saving…';
    try { const r = await api('/content', { method: 'PUT', body: { values: Object.fromEntries(keys.map(k => [k, CMS.draft[k]])) } }); CMS.saved = r.values; CMS.history = r.history; CMS.draft = {}; toast('Saved. The website is updated.'); $('#cHist').innerHTML = cHistory(); cRenderGroup(); cBar(); }
    catch (err) { if (err.message !== 'login') toast(err.message); }
    finally { el.textContent = 'Save & publish'; cBar(); }
    return;
  }
  if ((el = q('[data-cundo]'))) {
    if (cDirty().length && !confirm('You have unsaved changes. Undo anyway? Unsaved changes stay in the form.')) return;
    try { const r = await api('/content/undo/' + el.dataset.cundo, { method: 'POST' }); CMS.saved = r.values; CMS.history = r.history; $('#cHist').innerHTML = cHistory(); cRenderGroup(); toast('Change undone'); } catch (err) { if (err.message !== 'login') toast(err.message); }
  }
});
addEventListener('beforeunload', e => { if (cDirty().length) { e.preventDefault(); e.returnValue = ''; } });
addEventListener('hashchange', () => { if (!location.hash.startsWith('#/content') && cDirty().length && !confirm('You have unsaved website changes. Leave without saving?')) { history.back(); } else if (!location.hash.startsWith('#/content')) CMS.draft = {}; });


/* =====================================================================
   CUSTOMER LOGINS · website accounts (mobile + password)
   ===================================================================== */
const ACCV = { q: '' };
VIEWS.accounts = async function () {
  const list = await api('/accounts');
  const q = ACCV.q.toLowerCase(), rows = list.filter(a => !q || (a.name + ' ' + a.phone + ' ' + (a.email || '')).toLowerCase().includes(q));
  $('#main').innerHTML = `<div class="head"><div><p class="k">Store</p><h1>Customer logins</h1><p class="muted" style="margin:6px 0 0">Customers who created an account on the website with their mobile number. If someone forgets their password, reset it here and send them the new one.</p></div></div>
    <div class="card"><div class="ch"><h2>${int(list.length)} account${list.length === 1 ? '' : 's'}</h2><input id="accQ" placeholder="Search name, mobile or email" value="${esc(ACCV.q)}" style="max-width:280px"></div>
    ${rows.length ? `<div class="tblwrap"><table class="tbl"><thead><tr><th>Name</th><th>Mobile</th><th>Email</th><th class="num">Orders</th><th>Joined</th><th>Last login</th><th></th></tr></thead><tbody>
      ${rows.map(a => `<tr><td>${esc(a.name)}${a.locked ? ' <span class="tag cod">Locked</span>' : ''}</td><td><a href="https://wa.me/91${esc(a.phone)}" target="_blank" rel="noopener">${esc(a.phone)}</a></td><td>${esc(a.email || '—')}</td><td class="num">${int(a.orders)}</td><td>${when(a.created_at)}</td><td>${a.last_login ? when(a.last_login) : '—'}</td>
        <td style="white-space:nowrap"><button class="btn ghost sm" data-accreset="${a.id}">Reset password</button> <button class="link" data-accdel="${a.id}" data-n="${esc(a.name)}">Delete</button></td></tr>`).join('')}</tbody></table></div>`
      : `<p class="empty">${list.length ? 'No account matches your search.' : 'No customer has created an account yet.'}</p>`}</div>`;
  const qi = $('#accQ'); if (qi) qi.oninput = () => { ACCV.q = qi.value; clearTimeout(qi._t); qi._t = setTimeout(() => { rerender().then(() => { const n = $('#accQ'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }); }, 300); };
};
document.addEventListener('click', async e => {
  const r = e.target.closest('[data-accreset]');
  if (r) {
    if (!confirm('Reset this customer’s password? Their old password will stop working and they will be logged out.')) return;
    try {
      const d = await api('/accounts/' + r.dataset.accreset + '/reset', { method: 'POST' });
      const msg = `Namaste ${d.name.split(' ')[0]}, your RIANYA account password has been reset. Your new password is: ${d.temp}\nPlease log in at rianya.in/account and change it from your account page.`;
      $('#modalIn').innerHTML = `<div class="ch"><h2>New password for ${esc(d.name)}</h2><button class="btn ghost sm" data-close>Close</button></div>
        <p class="muted">Share it only with the customer, on their registered number. This password is shown once.</p>
        <p style="font:500 26px/1.2 ui-monospace,Menlo,monospace;letter-spacing:.06em;background:#F3F1ED;border-radius:12px;padding:14px 18px;margin:12px 0">${esc(d.temp)}</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap"><a class="btn wa" target="_blank" rel="noopener" href="https://wa.me/91${esc(d.phone)}?text=${encodeURIComponent(msg)}">Send on WhatsApp</a><button class="btn ghost" data-close>Done</button></div>`;
      $('#modal').hidden = false; rerender();
    } catch (err) { if (err.message !== 'login') toast(err.message); }
    return;
  }
  const d = e.target.closest('[data-accdel]');
  if (d) {
    if (!confirm(`Delete the website account of ${d.dataset.n}? Their orders stay in Orders; only the login is removed.`)) return;
    try { await api('/accounts/' + d.dataset.accdel, { method: 'DELETE' }); toast('Account deleted'); rerender(); } catch (err) { if (err.message !== 'login') toast(err.message); }
  }
});


/* =====================================================================
   CUSTOMER EMAILS · setup, test and log
   ===================================================================== */
VIEWS.emails = async function () {
  const d = await api('/emails');
  const KN = { confirmation: 'Order confirmation', dispatch: 'Dispatch', test: 'Test email' };
  $('#main').innerHTML = `<div class="head"><div><p class="k">Store</p><h1>Customer emails</h1><p class="muted" style="margin:6px 0 0">Customers who give an email at checkout get an <b>order confirmation</b> when the order is placed or paid, and a <b>dispatch email</b> with the tracking number when you mark the order Shipped.</p></div>
      <div class="acts"><a class="btn ghost sm" href="#/content/emails">Edit email text</a></div></div>
    <div class="g g11">
      <div class="card"><h2>${d.configured ? '✓ Email sending is on' : 'Email sending is not set up yet'}</h2>
        ${d.configured ? `<p class="muted">Sending from <b>${esc(d.from)}</b> through ${esc(d.host)}.</p><p class="muted small">Last 30 days: ${int(d.sent30)} sent${d.failed30 ? `, <b style="color:#9B3D33">${int(d.failed30)} failed</b>` : ''}.</p>`
        : `<ol style="margin:8px 0 0;padding-left:18px;display:grid;gap:8px;line-height:1.55">
            <li>In <b>resend.com</b>, go to <b>Domains</b>, add <b>rianya.in</b> and add the DNS records it shows at your domain provider. Wait until it says <b>Verified</b>.</li>
            <li>In Resend, go to <b>API Keys</b> and create a key with <b>Sending access</b>.</li>
            <li>In Vercel: Project → Settings → <b>Environment Variables</b>. Add <b>RESEND_API_KEY</b> = the key. Save and redeploy.</li>
            <li>Come back here and send a test email.</li></ol>`}</div>
      <div class="card"><h2>Send a test email</h2><p class="muted small">Sends a sample dispatch email, so you can see how customers receive it.</p>
        <form id="emTest" style="display:flex;gap:8px;flex-wrap:wrap"><input id="emTo" type="email" required placeholder="your@email.com" style="flex:1;min-width:200px"><button class="btn" ${d.configured ? '' : 'disabled'}>Send test</button></form></div>
    </div>
    <div class="card" style="margin-top:14px"><h2>Recent emails</h2>
      ${d.log.length ? `<div class="tblwrap"><table class="tbl"><thead><tr><th>When</th><th>Email</th><th>Order</th><th>To</th><th>Result</th></tr></thead><tbody>${d.log.map(m => `<tr ${m.order_id ? `class="click" data-oid="${esc(m.order_id)}"` : ''}><td>${when(m.at)}</td><td>${KN[m.kind] || esc(m.kind)}</td><td>${m.order_id ? esc(m.order_id) : '—'}</td><td>${esc(m.to_addr)}</td><td>${m.status === 'sent' ? '<span class="tag">Sent</span>' : `<span class="tag cod">${esc(m.status)}</span> <span class="muted small">${esc(m.error || '')}</span>`}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No emails yet.</p>'}</div>`;
  $('#emTest').addEventListener('submit', async e => { e.preventDefault(); const b = e.target.querySelector('button'); b.disabled = true; b.textContent = 'Sending…'; try { await api('/emails/test', { method: 'POST', body: { to: $('#emTo').value } }); toast('Test email sent. Check the inbox (and spam).'); rerender(); } catch (err) { if (err.message !== 'login') toast(err.message); b.disabled = false; b.textContent = 'Send test'; } });
};
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-oemail]'); if (!b) return;
  if (!confirm(b.textContent + ' to the customer now?')) return;
  b.disabled = true;
  try { await api('/orders/' + encodeURIComponent(b.dataset.oid2) + '/email', { method: 'POST', body: { kind: b.dataset.oemail } }); toast('Email sent'); openOrder(b.dataset.oid2); } catch (err) { if (err.message !== 'login') toast(err.message); b.disabled = false; }
});


/* =====================================================================
   DELHIVERY · live tracking setup and sync
   ===================================================================== */
VIEWS.courier = async function () {
  const d = await api('/courier');
  const msWhen = ms => new Date(ms).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const OST = { confirmed: 'New', packed: 'Packed', shipped: 'Shipped', out_for_delivery: 'Out for delivery', delivered: 'Delivered', rto: 'RTO', returned: 'Returned', cancelled: 'Cancelled' };
  $('#main').innerHTML = `<div class="head"><div><p class="k">Store</p><h1>Delhivery tracking</h1><p class="muted" style="margin:6px 0 0">When an order has courier <b>Delhivery</b> and an AWB number, its status updates by itself every 30 minutes: In transit → Shipped, Out for delivery, Delivered, or RTO. Customers see the latest Delhivery scan on the Track page.</p></div>
      <div class="acts">${d.configured ? '<button class="btn ghost sm" data-dlvtest>Test connection</button><button class="btn sm" data-dlvall>Check all parcels now</button>' : ''}</div></div>
    <div class="g g11">
      <div class="card"><h2>${d.configured ? '✓ Delhivery is connected' : 'Delhivery is not connected yet'}</h2>
        ${d.configured ? `<p class="muted">${int(d.open)} parcel${d.open === 1 ? '' : 's'} on the way right now.</p>${d.log[0] ? `<p class="muted small">Last check: ${when(d.log[0].at)} · ${int(d.log[0].checked)} checked, ${int(d.log[0].changed)} updated${d.log[0].info ? ` · <b style="color:#9B3D33">${esc(d.log[0].info)}</b>` : ''}</p>` : '<p class="muted small">First check runs within a minute of starting.</p>'}`
        : `<ol style="margin:8px 0 0;padding-left:18px;display:grid;gap:8px;line-height:1.55">
            <li>Log in to your <b>Delhivery One</b> panel (one.delhivery.com) with your Delhivery login.</li>
            <li>Open <b>Settings → API Setup</b> (sometimes called Developer / API) and copy your <b>API token</b>. If there is none, ask your Delhivery account manager for the “API token for tracking”.</li>
            <li>In Hostinger: Websites → rianya.in → <b>Environment variables</b>. Add <b>DELHIVERY_TOKEN</b> = the token. Save and redeploy.</li>
            <li>Come back here and click <b>Check all parcels now</b>.</li></ol>`}</div>
      <div class="card"><h2>How to ship an order</h2><ol style="margin:0;padding-left:18px;display:grid;gap:8px;line-height:1.55">
        <li>New orders are booked by themselves and get an AWB number (if automatic booking is on below). If a booking fails, open the order and press <b>Book with Delhivery</b>.</li>
        <li>Press <b>Download label</b>, print it, stick it on the parcel and mark the order <b>Packed</b>.</li>
        <li>Request a pickup below (once a day is enough). When Delhivery picks it up, the order moves to <b>Shipped</b> and the customer gets the dispatch email.</li></ol></div>
    </div>
    <div class="g g11" style="margin-top:14px">
      <div class="card"><h2>Booking settings</h2><p class="muted small" style="margin:0 0 10px">The box size and weight here are the default. You can change them on each order. The pickup location name must match your warehouse name in Delhivery One exactly (Settings → Pickup locations).</p>
        <form id="bkF" style="display:grid;gap:10px"><label>Pickup location name (as in Delhivery One)<input id="bkP" maxlength="80" value="${esc(d.book.cfg.pickup)}" placeholder="e.g. RIANYA Ahmedabad"></label>
          <div class="row"><label>Weight per product (g)<input id="bkU" type="number" min="1" value="${d.book.cfg.perUnit}"></label><label>Box + packing (g)<input id="bkK" type="number" min="0" value="${d.book.cfg.pack}"></label></div>
          <div class="row"><label>Box length (cm)<input id="bkL" type="number" min="1" value="${d.book.cfg.l}"></label><label>Width (cm)<input id="bkB" type="number" min="1" value="${d.book.cfg.b}"></label><label>Height (cm)<input id="bkH" type="number" min="1" value="${d.book.cfg.h}"></label></div>
          <div class="row"><label>HSN code<input id="bkS" value="${esc(d.book.cfg.hsn)}"></label><label>Mode<select id="bkM"><option ${d.book.cfg.mode === 'Surface' ? 'selected' : ''}>Surface</option><option ${d.book.cfg.mode === 'Express' ? 'selected' : ''}>Express</option></select></label></div>
          <label style="display:flex;gap:8px;align-items:center"><input id="bkA" type="checkbox" style="width:auto" ${d.book.cfg.auto ? 'checked' : ''}> Book new orders with Delhivery automatically</label>
          <button class="btn" style="justify-self:start">Save settings</button></form></div>
      <div class="card"><h2>Request a pickup</h2><p class="muted small" style="margin:0 0 10px">${int(d.book.packed)} booked parcel${d.book.packed === 1 ? '' : 's'} waiting for pickup.</p>
        <form id="puF" style="display:grid;gap:10px"><div class="row"><label>Date<input id="puD" type="date" required value="${new Date(Date.now() + 864e5).toISOString().slice(0, 10)}"></label><label>Time<input id="puT" type="time" required value="11:00"></label><label>Parcels<input id="puN" type="number" min="1" value="${Math.max(1, d.book.packed)}"></label></div>
          <button class="btn" style="justify-self:start" ${d.book.ready ? '' : 'disabled'}>Request pickup</button>${d.book.ready ? '' : '<p class="muted xs" style="margin:0">Connect Delhivery and save the pickup location name first.</p>'}</form>
        ${d.book.log.length ? `<h3 style="margin:16px 0 6px">Recent bookings</h3><div class="tblwrap"><table class="tbl"><thead><tr><th>When</th><th>What</th><th>Order</th><th>Result</th></tr></thead><tbody>${d.book.log.map(x => `<tr ${x.order_id ? `class="click" data-oid="${esc(x.order_id)}"` : ''}><td>${when(x.at)}</td><td>${({ book: 'Booking', box: 'Box size', cancel: 'Cancel', pickup: 'Pickup' })[x.kind] || esc(x.kind)}</td><td>${esc(x.order_id || '—')}</td><td>${x.ok ? `<span class="tag">OK</span> ${esc(x.waybill || '')} <span class="muted small">${esc(x.info || '')}</span>` : `<span class="tag cod">Failed</span> <span class="muted small">${esc(x.info || '')}</span>`}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>
    </div>
    ${d.recent.length ? `<div class="card" style="margin-top:14px"><h2>Latest Delhivery updates</h2><div class="tblwrap"><table class="tbl"><thead><tr><th>Order</th><th>Customer</th><th>AWB</th><th>Delhivery says</th><th>Order status</th><th>Checked</th></tr></thead><tbody>
      ${d.recent.map(x => `<tr class="click" data-oid="${esc(x.order_id)}"><td>${esc(x.order_id)}</td><td>${esc(x.customer_name)}</td><td>${esc(x.awb || '')}</td><td>${x.error ? `<span class="muted small">${esc(x.error)}</span>` : `${esc(x.status || '')}${x.location ? ' <span class="muted small">· ' + esc(x.location) + '</span>' : ''}`}</td><td>${OST[x.order_status] || esc(x.order_status)}</td><td>${x.checked_at ? msWhen(x.checked_at) : '—'}</td></tr>`).join('')}</tbody></table></div></div>` : ''}`;
  $('#bkF').onsubmit = async e => { e.preventDefault(); try { await api('/courier/settings', { method: 'POST', body: { pickup: $('#bkP').value, perUnit: $('#bkU').value, pack: $('#bkK').value, l: $('#bkL').value, b: $('#bkB').value, h: $('#bkH').value, hsn: $('#bkS').value, mode: $('#bkM').value, auto: $('#bkA').checked } }); toast('Booking settings saved'); rerender(); } catch (err) { if (err.message !== 'login') toast(err.message); } };
  $('#puF').onsubmit = async e => { e.preventDefault(); const b = e.target.querySelector('button'); if (!confirm(`Ask Delhivery to pick up ${$('#puN').value} parcel(s) on ${$('#puD').value} at ${$('#puT').value}?`)) return; b.disabled = true; try { const x = await api('/courier/pickup', { method: 'POST', body: { date: $('#puD').value, time: $('#puT').value, count: $('#puN').value } }); toast('Pickup requested. Delhivery pickup ID ' + x.pickupId); rerender(); } catch (err) { if (err.message !== 'login') toast(err.message); b.disabled = false; } };
};
document.addEventListener('click', async e => {
  const tst = e.target.closest('[data-dlvtest]');
  if (tst) { tst.disabled = true; tst.textContent = 'Testing…'; try { await api('/courier/test', { method: 'POST' }); toast('✓ Delhivery accepted the token. Connection works.'); } catch (err) { if (err.message !== 'login') toast('✗ ' + err.message); } tst.disabled = false; tst.textContent = 'Test connection'; return; }
  const one = e.target.closest('[data-dlvsync]'), all = e.target.closest('[data-dlvall]');
  if (!one && !all) return;
  const b = one || all; b.disabled = true; const t = b.textContent; b.textContent = 'Checking…';
  try {
    if (one) { const r = await api('/orders/' + encodeURIComponent(one.dataset.dlvsync) + '/courier-sync', { method: 'POST' }); toast(r.changed ? 'Order status updated from Delhivery' : 'Checked with Delhivery'); openOrder(one.dataset.dlvsync); rerender(); }
    else { const r = await api('/courier/sync', { method: 'POST' }); toast(`${r.checked} checked, ${r.changed} updated${r.warning ? ' · ' + r.warning : ''}`); rerender(); }
  } catch (err) { if (err.message !== 'login') toast(err.message); b.disabled = false; b.textContent = t; }
});

/* ---------- UTM link maker (Live tracking page) ---------- */
const UTM_SRC = [['Instagram bio', 'instagram', 'bio'], ['Instagram story / post', 'instagram', 'social'], ['Instagram ad', 'instagram', 'paid'], ['Facebook post', 'facebook', 'social'], ['Facebook ad', 'facebook', 'paid'], ['WhatsApp', 'whatsapp', 'message'], ['Google ad', 'google', 'cpc'], ['YouTube', 'youtube', 'video'], ['Snapchat', 'snapchat', 'social'], ['Influencer', 'influencer', 'collab'], ['Email', 'email', 'newsletter']];
const UTM_META = 'utm_source={{site_source_name}}&utm_medium=paid&utm_campaign={{campaign.name}}&utm_content={{ad.name}}';
function utmCard() {
  return `<div class="card" id="utmBox" style="margin-top:16px"><div class="ch"><h2>Make a UTM link</h2></div>
    <p class="muted small" style="margin:0 0 10px">Use a separate link for each ad, post or influencer. Then you can see here which one brought visits and orders.</p>
    <div class="row"><label>Page link<input id="utmU" value="https://www.rianya.in/"></label><label>Where will you use it?<select id="utmS">${UTM_SRC.map((x, i) => `<option value="${i}">${x[0]}</option>`).join('')}</select></label>
      <label>Campaign name<input id="utmC" maxlength="50" placeholder="e.g. new-year-sale"></label><label>Ad / post / person (optional)<input id="utmX" maxlength="60" placeholder="e.g. reel-1"></label></div>
    <div class="row" style="margin-top:10px"><label>Your link<input id="utmOut" readonly placeholder="Type a campaign name"></label><button class="btn" type="button" id="utmCopy" style="flex:0 0 auto">Copy link</button></div>
    <p class="muted small" style="margin:14px 0 6px"><b>Facebook &amp; Instagram ads:</b> in Ads Manager paste this once under Tracking → URL parameters. Meta fills in the campaign and ad names.</p>
    <div class="row"><input id="utmMeta" readonly aria-label="URL parameters for Meta ads" value="${esc(UTM_META)}"><button class="btn ghost" type="button" id="utmMetaCopy" style="flex:0 0 auto">Copy</button></div></div>`;
}
function utmWire() {
  const slug = v => v.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const make = () => {
    let u; try { const v = $('#utmU').value.trim(); u = new URL(/^https?:/i.test(v) ? v : 'https://' + v); } catch (e) { return ''; }
    const c = slug($('#utmC').value), x = slug($('#utmX').value), s = UTM_SRC[$('#utmS').value];
    if (!c || !/(^|\.)rianya\.in$/i.test(u.hostname)) return '';
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(k => u.searchParams.delete(k));
    u.searchParams.set('utm_source', s[1]); u.searchParams.set('utm_medium', s[2]); u.searchParams.set('utm_campaign', c); if (x) u.searchParams.set('utm_content', x);
    return u.href;
  };
  const show = () => { $('#utmOut').value = make(); };
  const copy = async (el, msg) => { if (!el.value) { toast('Enter a rianya.in page link and a campaign name in English letters.'); return; } try { await navigator.clipboard.writeText(el.value); } catch (e) { el.select(); document.execCommand('copy'); } toast(msg); };
  ['utmU', 'utmS', 'utmC', 'utmX'].forEach(i => $('#' + i).addEventListener('input', show));
  $('#utmCopy').addEventListener('click', () => copy($('#utmOut'), 'Link copied'));
  $('#utmMetaCopy').addEventListener('click', () => copy($('#utmMeta'), 'Copied'));
}

/* box size and weight for one order, typed by hand */
function boxFields(x) {
  const f = (id, label, v, max, step) => `<label style="flex:1 1 90px">${label}<input id="${id}" type="number" inputmode="decimal" min="${step}" max="${max}" step="${step}" value="${esc(v)}"></label>`;
  return `<div class="row" style="margin:0 0 12px">${f('dbL', 'Length (cm)', x.l, 200, 0.1)}${f('dbB', 'Width (cm)', x.b, 200, 0.1)}${f('dbH', 'Height (cm)', x.h, 200, 0.1)}${f('dbW', 'Weight (g)', x.gm, 50000, 1)}</div>`;
}
function readBox() {
  const b = { l: $('#dbL').value, b: $('#dbB').value, h: $('#dbH').value, gm: $('#dbW').value };
  if (Object.values(b).some(v => !(Number(v) > 0))) { toast('Enter box length, width, height and weight.'); return null; }
  return b;
}
const boxLine = b => `Box: ${b.l} × ${b.b} × ${b.h} cm · ${b.gm} g`;

document.addEventListener('click', async e => {
  const bx = e.target.closest('[data-dlvbox]');
  if (bx) {
    const b = readBox(); if (!b || !confirm(`Change the box on this Delhivery booking?\n\n${boxLine(b)}`)) return;
    bx.disabled = true;
    try { await api('/orders/' + encodeURIComponent(bx.dataset.dlvbox) + '/box', { method: 'POST', body: b }); toast('Box size updated in Delhivery'); } catch (err) { if (err.message !== 'login') toast(err.message); }
    bx.disabled = false; return;
  }
  const bk = e.target.closest('[data-dlvbook]');
  if (bk) {
    const box = readBox(); if (!box) return;
    if (!confirm(`Book order ${bk.dataset.dlvbook} with Delhivery now?\n\n${boxLine(box)}${bk.dataset.amt ? `\n\nCash on Delivery: Delhivery will collect ${bk.dataset.amt}.` : ''}\n\nThis creates a real shipment in your Delhivery account.`)) return;
    bk.disabled = true; bk.textContent = 'Booking…';
    try { const x = await api('/orders/' + encodeURIComponent(bk.dataset.dlvbook) + '/book', { method: 'POST', body: box }); toast('Booked. AWB ' + x.waybill + ' saved on the order.'); openOrder(bk.dataset.dlvbook); rerender(); } catch (err) { if (err.message !== 'login') toast(err.message); bk.disabled = false; bk.textContent = 'Book with Delhivery'; }
    return;
  }
  const lb = e.target.closest('[data-dlvlabel]');
  if (lb) { const w = window.open('', '_blank'); lb.disabled = true; try { const x = await api('/orders/' + encodeURIComponent(lb.dataset.dlvlabel) + '/label'); if (w) w.location = x.url; else location.href = x.url; } catch (err) { if (w) w.close(); if (err.message !== 'login') toast(err.message); } lb.disabled = false; return; }
  const cn = e.target.closest('[data-dlvcancel]');
  if (cn) { if (!confirm('Cancel this Delhivery booking? The AWB number will be removed from the order.')) return; cn.disabled = true; try { await api('/orders/' + encodeURIComponent(cn.dataset.dlvcancel) + '/cancel-booking', { method: 'POST' }); toast('Delhivery booking cancelled'); openOrder(cn.dataset.dlvcancel); rerender(); } catch (err) { if (err.message !== 'login') toast(err.message); cn.disabled = false; } return; }
  const pn = e.target.closest('[data-dlvpin]');
  if (pn) { pn.disabled = true; try { const x = await api('/courier/pincode/' + pn.dataset.dlvpin); toast(x.ok ? `✓ Delhivery delivers to ${x.pin}${x.city ? ' (' + x.city + ')' : ''}. COD ${x.cod ? 'available' : 'NOT available'}.` : `✗ Delhivery does not deliver to ${x.pin}.`); } catch (err) { if (err.message !== 'login') toast(err.message); } pn.disabled = false; }
});

/* =====================================================================
   META ADS · pixel, Conversions API, catalog feed
   ===================================================================== */
VIEWS.meta = async function () {
  const d = await api('/meta');
  const row = (ok, t, s) => `<li style="display:flex;gap:12px;align-items:flex-start;padding:10px 0;border-bottom:1px solid #EEE9E0"><span class="tag ${ok ? '' : 'cod'}" style="min-width:64px;text-align:center">${ok ? 'Done' : 'To do'}</span><div><b>${t}</b><div class="muted small" style="margin-top:2px">${s}</div></div></li>`;
  $('#main').innerHTML = `<div class="head"><div><p class="k">Marketing</p><h1>Meta ads</h1><p class="muted" style="margin:6px 0 0">Connects the website to Facebook &amp; Instagram ads, so Meta can see which ads bring sales and show your products in catalog ads.</p></div></div>
  <div class="g g11">
    <div class="card"><h2>Setup</h2><ul style="list-style:none;margin:0;padding:0">
      ${row(!!d.pixel, 'Meta Pixel' + (d.pixel ? ` · ${esc(d.pixel)}` : ''), d.pixel ? 'The website sends page views, product views, add to bag, checkout and purchases.' : 'Meta Events Manager → Connect data → Web → create a pixel. Paste its ID in <a href="#/content">Website content</a> → Contact details → “Meta Pixel ID”.')}
      ${row(d.token, 'Conversions API (server)', d.token ? 'Every confirmed order is also sent from the server, so sales are counted even when the pixel is blocked.' : 'Events Manager → your pixel → Settings → Conversions API → Generate access token. Add it in Hostinger → Environment variables as <b>META_CAPI_TOKEN</b>, then redeploy.')}
      ${row(d.dv, 'Domain verification', d.dv ? 'rianya.in verification tag is on the website.' : 'Business settings → Brand safety → Domains → add rianya.in → Meta-tag. Paste the code in <a href="#/content">Website content</a> → “Meta domain verification code”, then press Verify in Meta.')}
      ${row(false, 'Product catalog (for catalog ads)', `Commerce Manager → Catalogs → Add items → Data feed → Scheduled feed, URL:<br><code style="user-select:all">${esc(d.feed)}</code> · repeat daily.`)}
    </ul></div>
    <div class="card"><h2>Check the connection</h2>
      <p class="muted small" style="margin:0 0 10px">In Events Manager open <b>Test events</b>, copy the test code (like TEST12345) and send a test from here. It appears there within a minute.</p>
      <form id="mtF" style="display:flex;gap:8px;flex-wrap:wrap"><input id="mtC" placeholder="Test code (optional)" style="flex:1;min-width:180px"><button class="btn" ${d.pixel && d.token ? '' : 'disabled'}>Send test event</button></form>
      <p class="muted small" style="margin:14px 0 6px">Purchases sent to Meta in the last 30 days: <b>${int(d.sent30)}</b></p>
      ${d.log.length ? `<div class="tblwrap"><table class="tbl"><thead><tr><th>When</th><th>Event</th><th>Order</th><th>Result</th></tr></thead><tbody>${d.log.map(x => `<tr ${x.order_id ? `class="click" data-oid="${esc(x.order_id)}"` : ''}><td>${when(x.at)}</td><td>${esc(x.event)}</td><td>${esc(x.order_id || '—')}</td><td>${x.ok ? '<span class="tag">OK</span>' : '<span class="tag cod">Failed</span>'} <span class="muted small">${esc(x.info || '')}</span></td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Nothing sent yet.</p>'}
    </div>
  </div>`;
  $('#mtF').onsubmit = async e => { e.preventDefault(); const b = e.target.querySelector('button'); b.disabled = true; try { await api('/meta/test', { method: 'POST', body: { testCode: $('#mtC').value } }); toast('Test event sent. Check Events Manager → Test events.'); rerender(); } catch (err) { if (err.message !== 'login') toast(err.message); b.disabled = false; } };
};

/* =====================================================================
   REVIEWS · customers submit, you approve
   ===================================================================== */
const RVV = { f: 'pending' };
VIEWS.reviews = async function () {
  const list = await api('/reviews');
  const n = k => list.filter(r => r.status === k).length;
  const rows = list.filter(r => RVV.f === 'all' || r.status === RVV.f);
  const st = s => s === 'approved' ? '<span class="tag">Live on website</span>' : s === 'rejected' ? '<span class="tag cod">Rejected</span>' : '<span class="tag cod" style="background:#FFF4DC;color:#7A5A12">Waiting for you</span>';
  $('#main').innerHTML = `<div class="head"><div><p class="k">Store</p><h1>Reviews</h1><p class="muted" style="margin:6px 0 0">Customers write a review from the product page using their <b>order ID + mobile number</b> (only after the order is shipped). Nothing shows on the website until you press <b>Approve</b>.</p></div></div>
    <div class="card"><div class="ch" style="flex-wrap:wrap;gap:8px"><div style="display:flex;gap:6px;flex-wrap:wrap">${[['pending', 'Waiting', n('pending')], ['approved', 'Live', n('approved')], ['rejected', 'Rejected', n('rejected')], ['all', 'All', list.length]].map(([k, l, c]) => `<button class="btn sm ${RVV.f === k ? '' : 'ghost'}" data-rvf="${k}">${l} (${c})</button>`).join('')}</div></div>
    ${rows.length ? `<div style="display:grid;gap:12px">${rows.map(r => `<div style="border:1px solid #E6E1D9;border-radius:14px;padding:14px 16px;display:grid;gap:8px" data-rvrow="${r.id}">
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between"><div><b style="color:#A8743F;letter-spacing:2px">${'★'.repeat(r.stars)}<span style="opacity:.25">${'★'.repeat(5 - r.stars)}</span></b> &nbsp;<b>${esc(r.productName)}</b> <span class="muted small">· order <a href="#" data-oid="${esc(r.order_id)}" class="link">${esc(r.order_id)}</a> · ${when(r.created_at)}</span></div>${st(r.status)}</div>
        <p style="margin:0;line-height:1.55">“${esc(r.text)}”</p>
        <p class="muted small" style="margin:0">— ${esc(r.name)}${r.city ? ', ' + esc(r.city) : ''}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">${r.status !== 'approved' ? `<button class="btn sm" data-rvset="approved" data-id="${r.id}">Approve</button>` : `<button class="btn ghost sm" data-rvset="pending" data-id="${r.id}">Hide from website</button>`}
          ${r.status !== 'rejected' ? `<button class="btn ghost sm" data-rvset="rejected" data-id="${r.id}">Reject</button>` : ''}
          <button class="btn ghost sm" data-rvedit="${r.id}">Edit</button><button class="link" data-rvdel="${r.id}">Delete</button></div></div>`).join('')}</div>`
      : `<p class="empty">${RVV.f === 'pending' ? 'No review is waiting for approval.' : 'No reviews here yet.'}</p>`}</div>`;
  VIEWS.reviews._list = list;
};
document.addEventListener('click', async e => {
  const f = e.target.closest('[data-rvf]'); if (f) { RVV.f = f.dataset.rvf; rerender(); return; }
  const o = e.target.closest('[data-rvrow] [data-oid]'); if (o) { e.preventDefault(); openOrder(o.dataset.oid); return; }
  const s = e.target.closest('[data-rvset]');
  if (s) { s.disabled = true; try { await api('/reviews/' + s.dataset.id, { method: 'PATCH', body: { status: s.dataset.rvset } }); toast(s.dataset.rvset === 'approved' ? 'Approved. It is now on the website.' : s.dataset.rvset === 'rejected' ? 'Review rejected' : 'Hidden from the website'); rerender(); badges().catch(() => { }); } catch (err) { if (err.message !== 'login') toast(err.message); s.disabled = false; } return; }
  const d = e.target.closest('[data-rvdel]');
  if (d) { if (!confirm('Delete this review permanently?')) return; try { await api('/reviews/' + d.dataset.rvdel, { method: 'DELETE' }); toast('Review deleted'); rerender(); badges().catch(() => { }); } catch (err) { if (err.message !== 'login') toast(err.message); } return; }
  const ed = e.target.closest('[data-rvedit]');
  if (ed) {
    const r = (VIEWS.reviews._list || []).find(x => x.id == ed.dataset.rvedit); if (!r) return;
    $('#modalIn').innerHTML = `<div class="ch"><h2>Edit review</h2><button class="btn ghost sm" data-close>Close</button></div>
      <p class="muted small">Fix spelling or remove personal details. Please don't change what the customer meant.</p>
      <form id="rvForm" style="display:grid;gap:10px"><label>Stars<select id="rvS">${[5, 4, 3, 2, 1].map(n => `<option ${n === r.stars ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label>Name<input id="rvN" maxlength="40" value="${esc(r.name)}"></label><label>City<input id="rvC" maxlength="40" value="${esc(r.city || '')}"></label>
        <label>Review<textarea id="rvT" rows="5" maxlength="800">${esc(r.text)}</textarea></label>
        <div style="display:flex;gap:10px"><button class="btn">Save</button><button type="button" class="btn ghost" data-close>Cancel</button></div></form>`;
    $('#modal').hidden = false;
    $('#rvForm').onsubmit = async ev => { ev.preventDefault(); try { await api('/reviews/' + r.id, { method: 'PATCH', body: { stars: $('#rvS').value, name: $('#rvN').value, city: $('#rvC').value, text: $('#rvT').value } }); $('#modal').hidden = true; toast('Review saved'); rerender(); } catch (err) { if (err.message !== 'login') toast(err.message); } };
  }
});


api('/me').then(me => { ROLE = (me && me.role) || 'owner'; showApp(); }).catch(() => showLogin());
})();
