'use strict';
/* GST tax invoice (B2C) as a PDF, one per order.
   Invoice numbers run in order within each financial year (April–March): RY/26-27/0001, RY/26-27/0002 …
   Prices on the site include GST, so the invoice works the tax back out of the amount paid. */
const path = require('path');
const PDFDocument = require('pdfkit');
const { db } = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS invoices (
  order_id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  fy TEXT NOT NULL,
  seq INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);

const FONT = path.join(__dirname, '..', 'assets', 'fonts', 'Poppins-Regular.ttf');
const FONT_B = path.join(__dirname, '..', 'assets', 'fonts', 'Poppins-Medium.ttf');
const LOGO = path.join(__dirname, '..', 'public', 'admin', 'logo.png');
const INK = '#1F2B22', SOFT = '#5E6658', HAIR = '#DAD6CB', COP = '#A8693F', PAPER = '#F6F3ED';

const ct = (k, d) => { try { const C = require('./content'), o = C.overrides(); const v = o[k] != null && o[k] !== '' ? o[k] : (C.SCHEMA.fields[k] || {}).d; return v != null && v !== '' ? v : d; } catch (e) { return d; } };
const rcfg = () => { try { return require('./reports').cfg(); } catch (e) { return { gst_rate: 18, hsn: '3304', home_state: 'Gujarat', gstin: '' }; } };
const stateOf = pin => { try { return require('./reports').stateOf(pin); } catch (e) { return ''; } };
const r2 = n => Math.round(n * 100) / 100;
const rs = n => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const istDate = s => new Date(String(s || '').replace(' ', 'T') + 'Z');
const fmtDate = s => istDate(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

function fyOf(s) {
  const d = istDate(s), ist = new Date(d.getTime() + 5.5 * 3600000);
  const y = ist.getUTCFullYear(), m = ist.getUTCMonth();
  const start = m >= 3 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

/* the invoice number for an order: created once, then never changes */
function numberFor(o) {
  const have = db.prepare('SELECT number FROM invoices WHERE order_id=?').get(o.id);
  if (have) return have.number;
  const fy = fyOf(o.created_at);
  const tx = db.transaction(() => {
    const again = db.prepare('SELECT number FROM invoices WHERE order_id=?').get(o.id); if (again) return again.number;
    const seq = (db.prepare('SELECT MAX(seq) m FROM invoices WHERE fy=?').get(fy).m || 0) + 1;
    const number = `RY/${fy}/${String(seq).padStart(4, '0')}`;
    db.prepare('INSERT INTO invoices (order_id, number, fy, seq) VALUES (?,?,?,?)').run(o.id, number, fy, seq);
    return number;
  });
  return tx();
}
const issued = o => ['confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered', 'returned', 'rto', 'in_transit'].includes(o.status) && (o.pay_method === 'cod' || o.payment_status === 'PAID');
const fileName = n => 'RIANYA-Invoice-' + String(n).replace(/\//g, '-') + '.pdf';

/* build the PDF; resolves to a Buffer */
function pdf(o) {
  return new Promise((resolve, reject) => {
    try {
      const c = rcfg(), rate = Number(c.gst_rate) || 18, home = c.home_state || 'Gujarat';
      const no = numberFor(o), items = JSON.parse(o.items || '[]');
      const state = o.state || stateOf(o.pincode) || '';
      const intra = state && state.toLowerCase() === String(home).toLowerCase();
      const total = Number(o.total) || 0, taxable = r2(total * 100 / (100 + rate)), tax = r2(total - taxable);
      const cod = o.pay_method === 'cod';
      const seller = { name: ct('biz.name', 'RIANYA Beauty and Lifestyle'), addr: ct('biz.addr', ''), gstin: ct('biz.gstin', c.gstin || ''), email: ct('ct.email', 'hello@rianya.in'), phone: ct('ct.phone', '') };

      const doc = new PDFDocument({ size: 'A4', margin: 44, info: { Title: 'Tax invoice ' + no, Author: seller.name } });
      const bufs = []; doc.on('data', b => bufs.push(b)); doc.on('end', () => resolve(Buffer.concat(bufs))); doc.on('error', reject);
      doc.registerFont('R', FONT); doc.registerFont('B', FONT_B);
      const W = doc.page.width, L = 44, Rt = W - 44, CW = Rt - L;

      /* header */
      try { doc.image(LOGO, L, 40, { height: 46 }); } catch (e) { doc.font('B').fontSize(22).fillColor(INK).text('RIANYA', L, 46); }
      doc.font('B').fontSize(18).fillColor(INK).text('TAX INVOICE', L, 44, { width: CW, align: 'right' });
      doc.font('R').fontSize(8.5).fillColor(SOFT).text('Original for recipient', L, 68, { width: CW, align: 'right' });
      doc.moveTo(L, 100).lineTo(Rt, 100).lineWidth(0.8).strokeColor(HAIR).stroke();

      /* seller + invoice details */
      let y = 112;
      doc.font('B').fontSize(10).fillColor(INK).text(seller.name, L, y, { width: CW * 0.55 });
      doc.font('R').fontSize(8.5).fillColor(SOFT);
      const sl = [seller.addr, seller.gstin ? 'GSTIN: ' + seller.gstin : '', [seller.email, seller.phone].filter(Boolean).join(' · ')].filter(Boolean);
      doc.text(sl.join('\n'), L, y + 15, { width: CW * 0.55, lineGap: 1.5 });
      const det = [['Invoice no.', no], ['Invoice date', fmtDate(o.created_at)], ['Order no.', o.id], ['Place of supply', state || '—']];
      det.forEach(([k, v], i) => {
        doc.font('R').fontSize(8.5).fillColor(SOFT).text(k, L + CW * 0.6, y + i * 15, { width: CW * 0.18 });
        doc.font('B').fontSize(8.5).fillColor(INK).text(v, L + CW * 0.78, y + i * 15, { width: CW * 0.22, align: 'right' });
      });
      y = Math.max(doc.y, y + 64) + 14;

      /* bill to */
      doc.roundedRect(L, y, CW, 64, 8).fillColor(PAPER).fill();
      doc.font('R').fontSize(7.5).fillColor(COP).text('BILL TO / SHIP TO', L + 14, y + 10, { characterSpacing: 1 });
      doc.font('B').fontSize(10).fillColor(INK).text(o.customer_name, L + 14, y + 22);
      doc.font('R').fontSize(8.5).fillColor(SOFT).text(`${o.address}, ${o.city}${state ? ', ' + state : ''} ${o.pincode}\nPhone: ${o.customer_phone}${o.customer_email ? ' · ' + o.customer_email : ''}`, L + 14, y + 36, { width: CW - 28, lineGap: 1 });
      y += 80;

      /* items */
      const col = [L, L + CW * 0.50, L + CW * 0.62, L + CW * 0.72, L + CW * 0.86];
      const head = ['Item', 'HSN', 'Qty', 'Price', 'Amount'];
      doc.font('B').fontSize(8).fillColor(SOFT);
      head.forEach((h, i) => doc.text(h.toUpperCase(), col[i], y, { width: (i < 4 ? col[i + 1] - col[i] : Rt - col[i]) - 4, align: i >= 2 ? 'right' : 'left', characterSpacing: 0.6 }));
      y += 16; doc.moveTo(L, y).lineTo(Rt, y).lineWidth(0.6).strokeColor(HAIR).stroke(); y += 8;
      items.forEach(it => {
        const q = Number(it.q) || 1, pr = Number(it.price) || 0;
        doc.font('R').fontSize(9).fillColor(INK);
        const h = doc.heightOfString(it.name, { width: col[1] - col[0] - 8 });
        doc.text(it.name, col[0], y, { width: col[1] - col[0] - 8 });
        doc.text(c.hsn || '3304', col[1], y, { width: col[2] - col[1] - 4 });
        doc.text(String(q), col[2], y, { width: col[3] - col[2] - 4, align: 'right' });
        doc.text(rs(pr), col[3], y, { width: col[4] - col[3] - 4, align: 'right' });
        doc.text(rs(pr * q), col[4], y, { width: Rt - col[4], align: 'right' });
        y += Math.max(h, 12) + 8;
      });
      doc.moveTo(L, y).lineTo(Rt, y).lineWidth(0.6).strokeColor(HAIR).stroke(); y += 10;

      /* totals */
      const tl = [['Subtotal', rs(o.subtotal)]];
      if (Number(o.discount) > 0) tl.push([`Discount${o.coupon ? ' (' + o.coupon + ')' : ''}`, '− ' + rs(o.discount)]);
      if (Number(o.prepaid_discount) > 0) tl.push(['Online payment discount', '− ' + rs(o.prepaid_discount)]);
      tl.push([cod ? 'Shipping & COD handling' : 'Shipping', Number(o.shipping) > 0 ? rs(o.shipping) : 'Free']);
      const ro = r2(total - (Number(o.subtotal) - Number(o.discount || 0) - Number(o.prepaid_discount || 0) + Number(o.shipping || 0)));
      if (Math.abs(ro) >= 0.01) tl.push(['Round off', (ro < 0 ? '− ' : '+ ') + rs(Math.abs(ro))]);
      const tx0 = L + CW * 0.55, tw = Rt - tx0;
      tl.forEach(([k, v]) => { doc.font('R').fontSize(9).fillColor(SOFT).text(k, tx0, y, { width: tw * 0.6 }); doc.fillColor(INK).text(v, tx0 + tw * 0.6, y, { width: tw * 0.4, align: 'right' }); y += 15; });
      doc.moveTo(tx0, y).lineTo(Rt, y).lineWidth(0.6).strokeColor(HAIR).stroke(); y += 8;
      doc.font('B').fontSize(11).fillColor(INK).text('Invoice total', tx0, y, { width: tw * 0.6 }).text(rs(total), tx0 + tw * 0.6, y, { width: tw * 0.4, align: 'right' }); y += 20;
      doc.font('R').fontSize(8).fillColor(SOFT).text('All prices include GST.', tx0, y, { width: tw, align: 'right' }); y += 18;

      /* tax summary */
      const ty = y;
      doc.font('B').fontSize(8).fillColor(SOFT).text('TAX SUMMARY', L, ty, { characterSpacing: 0.6 });
      const rows = [['Taxable value', rs(taxable)]].concat(intra ? [[`CGST @ ${rate / 2}%`, rs(r2(tax / 2))], [`SGST @ ${rate / 2}%`, rs(r2(tax - r2(tax / 2)))]] : [[`IGST @ ${rate}%`, rs(tax)]]).concat([['Total tax', rs(tax)]]);
      let yy = ty + 16;
      rows.forEach(([k, v]) => { doc.font('R').fontSize(8.5).fillColor(SOFT).text(k, L, yy, { width: CW * 0.25 }); doc.fillColor(INK).text(v, L + CW * 0.25, yy, { width: CW * 0.18, align: 'right' }); yy += 14; });

      /* payment box */
      const bx = L + CW * 0.5, by = ty - 2, bw = CW * 0.5, bh = 78;
      doc.roundedRect(bx, by, bw, bh, 8).fillColor(cod ? '#FFF4DC' : '#E6EFE6').fill();
      doc.font('B').fontSize(7.5).fillColor(cod ? '#7A5A12' : '#2F5A3A').text(cod ? 'PAYMENT · CASH ON DELIVERY' : 'PAYMENT · PAID IN ADVANCE', bx + 14, by + 10, { characterSpacing: 0.8 });
      if (cod) {
        doc.font('B').fontSize(15).fillColor(INK).text(rs(total), bx + 14, by + 24);
        doc.font('R').fontSize(8.5).fillColor(SOFT).text('to be paid to the delivery partner when your order arrives.', bx + 14, by + 46, { width: bw - 28 });
      } else {
        doc.font('B').fontSize(15).fillColor(INK).text(rs(total) + ' received', bx + 14, by + 24);
        doc.font('R').fontSize(8.5).fillColor(SOFT).text(`Paid online${o.cf_payment_id ? ' · Payment ID ' + o.cf_payment_id : ''}. Nothing to pay on delivery.`, bx + 14, by + 46, { width: bw - 28 });
      }
      y = Math.max(yy, by + bh) + 26;

      /* footer */
      doc.moveTo(L, y).lineTo(Rt, y).lineWidth(0.6).strokeColor(HAIR).stroke(); y += 10;
      doc.font('R').fontSize(8).fillColor(SOFT).text(`Amount in words: ${words(Math.round(total))} rupees only.`, L, y, { width: CW }); y = doc.y + 6;
      doc.text('Supply is not subject to reverse charge. This is a computer-generated invoice and does not need a signature.', L, y, { width: CW }); y = doc.y + 6;
      doc.text(`Questions about this invoice? Write to ${seller.email}.`, L, y, { width: CW });
      doc.end();
    } catch (e) { reject(e); }
  });
}

/* 1234 -> "One thousand two hundred thirty-four" (Indian system) */
function words(n) {
  const a = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const b = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  const two = x => x < 20 ? a[x] : b[Math.floor(x / 10)] + (x % 10 ? '-' + a[x % 10] : '');
  const three = x => (x >= 100 ? a[Math.floor(x / 100)] + ' hundred' + (x % 100 ? ' ' : '') : '') + (x % 100 ? two(x % 100) : '');
  if (!n) return 'Zero';
  let s = '', cr = Math.floor(n / 1e7), lk = Math.floor(n / 1e5) % 100, th = Math.floor(n / 1e3) % 100, rest = n % 1000;
  if (cr) s += three(cr) + ' crore ';
  if (lk) s += two(lk) + ' lakh ';
  if (th) s += two(th) + ' thousand ';
  if (rest) s += three(rest);
  s = s.trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

module.exports = { pdf, numberFor, issued, fileName };
