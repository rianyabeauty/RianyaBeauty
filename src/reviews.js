'use strict';
const { sql } = require('./db');
const S = require('./store');

const PRODUCTS = { cleanser: 'Hydrating Silk Cleanser', serum: 'Radiance Revival Serum', cream: 'Silk-Shield Ceramide Cream' };
const OK_STATUS = ['shipped', 'out_for_delivery', 'delivered', 'in_transit'];
const clean = (v, max) => String(v == null ? '' : v).replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const normPhone = p => String(p || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
const err = (m, c = 400) => { const e = new Error(m); e.status = c; return e; };

async function productName(id) {
  if (PRODUCTS[id]) return PRODUCTS[id];
  try { const { list } = await S.catalog(); const p = list.find(x => x.id === id); return p ? p.name : id; } catch (e) { return id; }
}

async function orderProducts(o) {
  const out = new Set();
  let sets = {};
  try { const { list } = await S.catalog(); list.forEach(p => { if (Array.isArray(p.items) && p.items.length) sets[p.id] = p.items; }); } catch (e) { }
  JSON.parse(o.items || '[]').forEach(i => {
    if (PRODUCTS[i.id]) out.add(i.id);
    (sets[i.id] || []).forEach(x => { const id = typeof x === 'string' ? x : x && x.id; if (PRODUCTS[id]) out.add(id); });
  });
  return [...out];
}

async function lookup(orderId, phone) {
  const id = clean(orderId, 20).toUpperCase(), ph = normPhone(phone);
  if (!id || !/^[6-9]\d{9}$/.test(ph)) throw err('Enter your order ID and the 10-digit mobile number used on the order.');
  const rows = await sql`SELECT * FROM orders WHERE id=${id}`;
  const o = rows[0];
  if (!o || normPhone(o.customer_phone) !== ph) throw err('We could not find an order with this ID and mobile number.', 404);
  if (!OK_STATUS.includes(o.status)) throw err('You can review once your order has been shipped. Please try again after it reaches you.');
  const doneRows = await sql`SELECT product_id FROM reviews WHERE order_id=${id}`;
  const done = new Set(doneRows.map(r => r.product_id));
  const prods = await orderProducts(o);
  const list = await Promise.all(prods.map(async p => ({ id: p, name: await productName(p), done: done.has(p) })));
  if (!list.length) throw err('This order has no product we can take a review for.');
  return { order: id, name: o.customer_name.split(' ')[0], city: o.city, products: list };
}

async function submit(b) {
  const L = await lookup(b.orderId, b.phone);
  const pid = clean(b.product, 30), it = L.products.find(p => p.id === pid);
  if (!it) throw err('Please choose a product from this order.');
  if (it.done) throw err('You have already reviewed this product for this order. Thank you!', 409);
  const stars = parseInt(b.stars, 10);
  if (!(stars >= 1 && stars <= 5)) throw err('Please choose a star rating.');
  const text = clean(b.text, 800);
  if (text.length < 15) throw err('Please write a few words (at least 15 characters) about your experience.');
  const name = clean(b.name, 40) || L.name, city = clean(b.city, 40) || clean(L.city, 40);
  await sql`INSERT INTO reviews (product_id,order_id,stars,name,city,text) VALUES (${pid},${L.order},${stars},${name},${city},${text})`;
  return { ok: true };
}

async function approved() {
  const rows = await sql`SELECT id,product_id,stars,name,city,text,at FROM reviews WHERE status='approved' ORDER BY id DESC LIMIT 200`;
  return await Promise.all(rows.map(async r => ({ id: r.id, product: r.product_id, productName: await productName(r.product_id), stars: r.stars, name: r.name, city: r.city || '', text: r.text, date: r.at ? r.at.slice(0, 10) : '' })));
}

async function adminList() {
  const rows = await sql`SELECT * FROM reviews ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, id DESC LIMIT 500`;
  return await Promise.all(rows.map(async r => ({ ...r, productName: await productName(r.product_id) })));
}

async function adminUpdate(id, b) {
  const rows = await sql`SELECT * FROM reviews WHERE id=${id}`;
  if (!rows.length) throw err('Review not found.', 404);
  const r = rows[0];
  const status = ['pending', 'approved', 'rejected'].includes(b.status) ? b.status : r.status;
  const stars = b.stars != null ? Math.max(1, Math.min(5, parseInt(b.stars, 10) || r.stars)) : r.stars;
  const name = b.name != null ? (clean(b.name, 40) || r.name) : r.name;
  const city = b.city != null ? clean(b.city, 40) : r.city;
  const text = b.text != null ? (clean(b.text, 800) || r.text) : r.text;
  await sql`UPDATE reviews SET status=${status},stars=${stars},name=${name},city=${city},text=${text} WHERE id=${id}`;
  return { ok: true };
}

async function adminDelete(id) {
  await sql`DELETE FROM reviews WHERE id=${id}`;
}

async function pendingCount() {
  try { const rows = await sql`SELECT COUNT(*) n FROM reviews WHERE status='pending'`; return parseInt(rows[0].n); } catch (e) { return 0; }
}

module.exports = { lookup, submit, approved, adminList, adminUpdate, adminDelete, pendingCount, PRODUCTS };
