'use strict';
const { db } = require('./db');

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const CFG = () => ({
  freeAbove: num(process.env.FREE_SHIPPING_ABOVE, 899),
  prepaidShip: num(process.env.PREPAID_SHIPPING, 49),
  codFee: num(process.env.COD_FEE, 79),
  prepaidPct: num(process.env.PREPAID_DISCOUNT_PERCENT, 5),
  codEnabled: String(process.env.COD_ENABLED || 'true') !== 'false'
});

function allProducts() {
  return db.prepare('SELECT * FROM products ORDER BY sort, id').all().map(r => ({ ...r, items: r.items ? JSON.parse(r.items) : null, active: !!r.active }));
}
function catalog() {
  const list = allProducts();
  const byId = Object.fromEntries(list.map(p => [p.id, p]));
  list.forEach(p => { if (p.kind === 'set') p.available = Math.min(...p.items.map(i => (byId[i] ? byId[i].stock : 0))); else p.available = p.stock; });
  return { list, byId };
}

function coupon(code) {
  if (!code) return null;
  const c = db.prepare('SELECT * FROM coupons WHERE code=? AND active=1').get(String(code).trim().toUpperCase());
  if (!c) return null;
  if (c.expires_at && new Date(c.expires_at) < new Date()) return null;
  return c;
}

/* Server-side price calculation (the browser total is never trusted) */
function quote(cartIn, couponCode, pay) {
  const { byId } = catalog();
  if (!Array.isArray(cartIn) || !cartIn.length) throw httpErr(400, 'Your bag is empty.');
  if (cartIn.length > 20) throw httpErr(400, 'Too many lines in the bag.');
  const lines = [];
  const units = {};
  for (const l of cartIn) {
    const p = byId[String(l && l.id)];
    const q = Math.floor(Number(l && l.q));
    if (!p || !p.active) throw httpErr(400, 'One of the products is no longer available.');
    if (!Number.isInteger(q) || q < 1 || q > 20) throw httpErr(400, 'Invalid quantity.');
    lines.push({ id: p.id, name: p.name, q, price: p.price, line: p.price * q });
    (p.kind === 'set' ? p.items : [p.id]).forEach(i => { units[i] = (units[i] || 0) + q; });
  }
  for (const [k, v] of Object.entries(units)) {
    if (!byId[k] || byId[k].stock < v) throw httpErr(409, `Sorry, ${byId[k] ? byId[k].name : k} is out of stock for this quantity.`);
  }
  const cfg = CFG();
  const c = coupon(couponCode);
  const sub = lines.reduce((s, l) => s + l.line, 0);

  /* auto-apply best set price when individual products in the cart match a bundle */
  const allSets = allProducts().filter(p => p.kind === 'set' && p.active);
  let routineSaving = 0, routineLabel = '';
  const indivIds = lines.filter(l => { const p = byId[l.id]; return p && p.kind !== 'set'; }).map(l => l.id);
  allSets.forEach(s => {
    if (!s.items || !s.items.every(i => indivIds.includes(i))) return;
    const sepPrice = s.items.reduce((acc, i) => acc + (byId[i] ? byId[i].price : 0), 0);
    const saving = sepPrice - s.price;
    if (saving > routineSaving) { routineSaving = saving; routineLabel = s.name; }
  });

  const discount = c ? round2(sub * c.percent / 100) : 0;
  const after = sub - routineSaving - discount;
  const isCod = pay === 'cod';
  const prepaid = !isCod ? round2(after * cfg.prepaidPct / 100) : 0;
  const shipping = 0;
  const total = Math.round(after - prepaid + shipping);
  return { lines, units, subtotal: sub, routine_saving: routineSaving, routine_label: routineLabel, discount, coupon: c ? c.code : null, prepaid_discount: prepaid, shipping, total };
}

function deductStock(orderId) {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
  if (!o || o.stock_deducted) return;
  const { byId } = catalog();
  const units = {};
  JSON.parse(o.items).forEach(l => { const p = byId[l.id]; (p && p.kind === 'set' ? p.items : [l.id]).forEach(i => { units[i] = (units[i] || 0) + l.q; }); });
  const upd = db.prepare('UPDATE products SET stock = MAX(0, stock - ?), updated_at=datetime(\'now\') WHERE id=?');
  const mv = db.prepare('INSERT INTO stock_moves (product_id,qty,reason) VALUES (?,?,?)');
  db.transaction(() => {
    Object.entries(units).forEach(([k, v]) => { upd.run(v, k); mv.run(k, -v, 'Order ' + orderId); });
    db.prepare('UPDATE orders SET stock_deducted=1 WHERE id=?').run(orderId);
  })();
}
function restoreStock(orderId, why) {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId);
  if (!o || !o.stock_deducted) return;
  const { byId } = catalog();
  const units = {};
  JSON.parse(o.items).forEach(l => { const p = byId[l.id]; (p && p.kind === 'set' ? p.items : [l.id]).forEach(i => { units[i] = (units[i] || 0) + l.q; }); });
  db.transaction(() => {
    Object.entries(units).forEach(([k, v]) => { db.prepare('UPDATE products SET stock = stock + ? WHERE id=?').run(v, k); db.prepare('INSERT INTO stock_moves (product_id,qty,reason) VALUES (?,?,?)').run(k, v, why || ('Cancelled ' + orderId)); });
    db.prepare('UPDATE orders SET stock_deducted=0 WHERE id=?').run(orderId);
  })();
}

function nextOrderId() {
  const r = db.prepare("SELECT id FROM orders ORDER BY CAST(substr(id,3) AS INTEGER) DESC LIMIT 1").get();
  const n = r ? parseInt(r.id.slice(2), 10) + 1 : 1001;
  return 'RY' + n;
}
function addEvent(orderId, status, note) {
  db.prepare('INSERT INTO order_events (order_id,status,note) VALUES (?,?,?)').run(orderId, status, note || null);
}

const round2 = n => Math.round(n * 100) / 100;
function httpErr(status, msg) { const e = new Error(msg); e.status = status; return e; }

/* ---------- custom products (added from admin) ---------- */
const CAT_LABEL = { cleanser: 'Cleanser', serum: 'Serum', moisturiser: 'Moisturiser', other: 'Essential' };
const pslug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const sArr = (v, n = 8) => (Array.isArray(v) ? v : String(v || '').split('\n')).map(x => String(x || '').trim()).filter(Boolean).slice(0, n);

function addProduct(b) {
  b = b || {};
  const name = String(b.name || '').trim().slice(0, 80);
  if (name.length < 2) throw httpErr(400, 'Enter the product name.');
  const price = Math.round(Number(b.price));
  if (!(price > 0 && price < 1000000)) throw httpErr(400, 'Enter a valid price.');
  const mrp = b.mrp ? Math.round(Number(b.mrp)) : price;
  const size = String(b.size || '').trim().slice(0, 30) || null;
  const cat = ['cleanser', 'serum', 'moisturiser', 'other'].includes(b.cat) ? b.cat : 'other';
  const stock = Math.max(0, Math.round(Number(b.stock) || 0));
  let id = pslug(b.id || name) || ('product-' + Date.now().toString(36));
  if (db.prepare('SELECT 1 FROM products WHERE id=?').get(id)) { let i = 2; while (db.prepare('SELECT 1 FROM products WHERE id=?').get(id + '-' + i)) i++; id = id + '-' + i; }
  const imgs = sArr(b.imgs, 4).filter(s => /^\/media\/[a-f0-9]{20}\.(jpg|png|webp)$/.test(s));
  const content = {
    badge: String(b.badge || CAT_LABEL[cat]).trim().slice(0, 40),
    short: String(b.short || '').trim().slice(0, 160),
    concern: String(b.concern || b.short || '').trim().slice(0, 120),
    tagline: String(b.tagline || b.short || '').trim().slice(0, 240),
    about: String(b.about || b.body || '').trim().slice(0, 4000),
    use: String(b.use || '').trim().slice(0, 2000),
    suit: String(b.suit || '').trim().slice(0, 1000),
    care: String(b.care || '').trim().slice(0, 1000),
    ben: sArr(b.ben, 6),
    claims: sArr(b.claims, 6),
    key: Array.isArray(b.key) ? b.key.slice(0, 8).map(k => ({ n: String(k.n || '').slice(0, 60), p: String(k.p || '').slice(0, 16), r: String(k.r || '').slice(0, 300) })) : [],
    imgs
  };
  const sku = String(b.sku || ('RY-' + id.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))).slice(0, 30);
  const maxSort = db.prepare('SELECT MAX(sort) m FROM products').get().m || 0;
  db.prepare(`INSERT INTO products (id,kind,name,sku,price,mrp,size,stock,reorder_level,active,sort,route,cat,content,custom)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`).run(id, 'product', name, sku, price, mrp, size, stock, 30, b.active === false ? 0 : 1, maxSort + 1, 'p-' + id, cat, JSON.stringify(content));
  return { id, route: 'p-' + id };
}

function customRows() { return db.prepare("SELECT * FROM products WHERE custom=1 AND active=1 ORDER BY sort, id").all(); }

/* shaped for the storefront: window.RIANYA_CUSTOM + window.RIANYA_CUSTOM_CONTENT */
function customForStore() {
  const rows = customRows();
  const products = [], content = {};
  rows.forEach(r => {
    let c = {}; try { c = JSON.parse(r.content || '{}'); } catch (e) { }
    products.push({ id: r.id, route: r.route || ('p-' + r.id), name: r.name, short: c.short || '', price: r.price, mrp: r.mrp || r.price, size: r.size || '', stepN: '', cat: r.cat || 'other', custom: true, catLabel: CAT_LABEL[r.cat] || 'Essential', imgs: Array.isArray(c.imgs) ? c.imgs : [] });
    const k = 'p.' + r.id + '.';
    content[k + 'badge'] = c.badge || (CAT_LABEL[r.cat] || 'Essential');
    content[k + 'short'] = c.short || '';
    content[k + 'concern'] = c.concern || c.short || '';
    content[k + 'about'] = c.about || '';
    content[k + 'use'] = c.use || '';
    content[k + 'suit'] = c.suit || '';
    content[k + 'care'] = c.care || '';
    content[k + 'ben'] = c.ben || [];
    content[k + 'claims'] = c.claims || [];
    content[k + 'key'] = c.key || [];
    content[k + 'imgs'] = c.imgs || [];
  });
  return { products, content };
}

/* route map entries for SEO / clean URLs */
function customRoutes() { return customRows().map(r => ({ r: r.route || ('p-' + r.id), p: '/products/' + r.id, product: r.id })); }

module.exports = { CFG, catalog, allProducts, coupon, quote, deductStock, restoreStock, nextOrderId, addEvent, httpErr, addProduct, customForStore, customRoutes };
