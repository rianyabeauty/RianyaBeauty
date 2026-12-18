'use strict';
/* Customer reviews.
   A customer submits a review with their order ID + the mobile number used on that order.
   We only accept it if that order contains the product (directly or inside a set) and has been
   shipped or delivered. Every review waits as "pending" until the admin approves it. */
const { db } = require('./db');
const S = require('./store');

db.exec(`CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  product_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  stars INTEGER NOT NULL,
  name TEXT NOT NULL,
  city TEXT,
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  decided_at TEXT,
  UNIQUE(order_id, product_id)
)`);

const PRODUCTS = { cleanser: 'Hydrating Silk Cleanser', serum: 'Radiance Revival Serum', cream: 'Silk-Shield Ceramide Cream' };
const OK_STATUS = ['shipped', 'out_for_delivery', 'delivered', 'in_transit'];
const clean = (v, max) => String(v == null ? '' : v).replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const normPhone = p => String(p || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
const err = (m, c = 400) => { const e = new Error(m); e.status = c; return e; };

function productName(id) {
  if (PRODUCTS[id]) return PRODUCTS[id];
  try { const p = S.catalog().list.find(x => x.id === id); return p ? p.name : id; } catch (e) { return id; }
}
/* products inside an order: sets are opened up into their single products */
function orderProducts(o) {
  const out = new Set();
  let sets = {};
  try { S.catalog().list.forEach(p => { if (Array.isArray(p.items) && p.items.length) sets[p.id] = p.items; }); } catch (e) { }
  JSON.parse(o.items || '[]').forEach(i => {
    if (PRODUCTS[i.id]) out.add(i.id);
    (sets[i.id] || []).forEach(x => { const id = typeof x === 'string' ? x : x && x.id; if (PRODUCTS[id]) out.add(id); });
  });
  return [...out];
}

/* step 1 (public): check the order, return which products can be reviewed */
function lookup(orderId, phone) {
  const id = clean(orderId, 20).toUpperCase(), ph = normPhone(phone);
  if (!id || !/^[6-9]\d{9}$/.test(ph)) throw err('Enter your order ID and the 10-digit mobile number used on the order.');
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  if (!o || normPhone(o.customer_phone) !== ph) throw err('We could not find an order with this ID and mobile number.', 404);
  if (!OK_STATUS.includes(o.status)) throw err('You can review once your order has been shipped. Please try again after it reaches you.');
  const done = new Set(db.prepare('SELECT product_id FROM reviews WHERE order_id=?').all(id).map(r => r.product_id));
  const list = orderProducts(o).map(p => ({ id: p, name: productName(p), done: done.has(p) }));
  if (!list.length) throw err('This order has no product we can take a review for.');
  return { order: id, name: o.customer_name.split(' ')[0], city: o.city, products: list };
}

/* step 2 (public): save the review as pending */
function submit(b) {
  const L = lookup(b.orderId, b.phone);
  const pid = clean(b.product, 30), it = L.products.find(p => p.id === pid);
  if (!it) throw err('Please choose a product from this order.');
  if (it.done) throw err('You have already reviewed this product for this order. Thank you!', 409);
  const stars = parseInt(b.stars, 10);
  if (!(stars >= 1 && stars <= 5)) throw err('Please choose a star rating.');
  const text = clean(b.text, 800);
  if (text.length < 15) throw err('Please write a few words (at least 15 characters) about your experience.');
  const name = clean(b.name, 40) || L.name, city = clean(b.city, 40) || clean(L.city, 40);
  db.prepare('INSERT INTO reviews (product_id,order_id,stars,name,city,text) VALUES (?,?,?,?,?,?)').run(pid, L.order, stars, name, city, text);
  return { ok: true };
}

/* public list: approved only, newest first, no order IDs */
function approved() {
  return db.prepare("SELECT id,product_id,stars,name,city,text,created_at FROM reviews WHERE status='approved' ORDER BY datetime(decided_at) DESC, id DESC LIMIT 200").all()
    .map(r => ({ id: r.id, product: r.product_id, productName: productName(r.product_id), stars: r.stars, name: r.name, city: r.city || '', text: r.text, date: r.created_at.slice(0, 10) }));
}

/* admin */
function adminList() {
  const rows = db.prepare('SELECT * FROM reviews ORDER BY CASE status WHEN \'pending\' THEN 0 ELSE 1 END, id DESC LIMIT 500').all();
  return rows.map(r => ({ ...r, productName: productName(r.product_id) }));
}
function adminUpdate(id, b) {
  const r = db.prepare('SELECT * FROM reviews WHERE id=?').get(id); if (!r) throw err('Review not found.', 404);
  const status = ['pending', 'approved', 'rejected'].includes(b.status) ? b.status : r.status;
  const stars = b.stars != null ? Math.max(1, Math.min(5, parseInt(b.stars, 10) || r.stars)) : r.stars;
  const name = b.name != null ? (clean(b.name, 40) || r.name) : r.name;
  const city = b.city != null ? clean(b.city, 40) : r.city;
  const text = b.text != null ? (clean(b.text, 800) || r.text) : r.text;
  db.prepare(`UPDATE reviews SET status=?,stars=?,name=?,city=?,text=?,decided_at=CASE WHEN ?<>status THEN datetime('now') ELSE decided_at END WHERE id=?`).run(status, stars, name, city, text, status, id);
  return { ok: true };
}
function adminDelete(id) { db.prepare('DELETE FROM reviews WHERE id=?').run(id); }
function pendingCount() { try { return db.prepare("SELECT COUNT(*) n FROM reviews WHERE status='pending'").get().n; } catch (e) { return 0; } }

module.exports = { lookup, submit, approved, adminList, adminUpdate, adminDelete, pendingCount, PRODUCTS };
