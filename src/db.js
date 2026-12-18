'use strict';
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

/* Data folder. On Hostinger each deploy lives in a new hbuilds/versions/<id> folder,
   so keep the database outside it (domains/<site>/rianya-data) to survive redeploys. */
const hb = __dirname.indexOf(path.sep + 'hbuilds' + path.sep);
const DATA_DIR = process.env.DATA_DIR
  || (hb > -1 ? path.join(__dirname.slice(0, hb), 'rianya-data') : path.join(__dirname, '..', 'data'));
console.log('  Data folder: ' + DATA_DIR);
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, 'rianya.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('product','set')),
  name TEXT NOT NULL,
  sku TEXT,
  price INTEGER NOT NULL,
  mrp INTEGER,
  size TEXT,
  items TEXT,              -- JSON array of product ids (sets only)
  stock INTEGER DEFAULT 0, -- products only; sets use their items' stock
  reorder_level INTEGER DEFAULT 30,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS coupons (
  code TEXT PRIMARY KEY,
  percent REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT,
  note TEXT
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL,
  pay_method TEXT NOT NULL,
  payment_status TEXT NOT NULL DEFAULT 'PENDING',
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT,
  address TEXT NOT NULL,
  city TEXT NOT NULL,
  pincode TEXT NOT NULL,
  items TEXT NOT NULL,
  subtotal REAL NOT NULL,
  discount REAL NOT NULL DEFAULT 0,
  prepaid_discount REAL NOT NULL DEFAULT 0,
  shipping REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL,
  coupon TEXT,
  cf_order_id TEXT,
  cf_payment_id TEXT,
  courier TEXT,
  awb TEXT,
  admin_note TEXT,
  stock_deducted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_orders_cf ON orders(cf_order_id);
CREATE TABLE IF NOT EXISTS order_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL,
  note TEXT
);
CREATE TABLE IF NOT EXISTS stock_moves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  product_id TEXT NOT NULL,
  qty INTEGER NOT NULL,
  reason TEXT
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  name TEXT, email TEXT, order_ref TEXT, message TEXT,
  handled INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS subscribers (
  email TEXT PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  source TEXT
);
CREATE TABLE IF NOT EXISTS webhook_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  idempotency_key TEXT UNIQUE,
  type TEXT, body TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
`);

/* ---------- lightweight migrations ---------- */
function addCol(table, col, decl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${decl}`);
}
addCol('products', 'route', 'TEXT');
addCol('products', 'cat', 'TEXT');
addCol('products', 'content', 'TEXT');
addCol('products', 'custom', 'INTEGER DEFAULT 0');
/* ensure events table exists before migration */
db.exec(`CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  sid TEXT NOT NULL,
  type TEXT NOT NULL,
  product TEXT,
  path TEXT,
  ref TEXT,
  utm_source TEXT, utm_medium TEXT, utm_campaign TEXT,
  device TEXT
)`);
/* visitor location tracking */
addCol('events', 'ip', 'TEXT');
addCol('events', 'country', 'TEXT');
addCol('events', 'city', 'TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS geo (ip TEXT PRIMARY KEY, country TEXT, region TEXT, city TEXT, at TEXT DEFAULT CURRENT_TIMESTAMP)`);
/* abandoned checkouts — contact details captured before the order is placed */
db.exec(`CREATE TABLE IF NOT EXISTS draft_checkouts (id INTEGER PRIMARY KEY AUTOINCREMENT, sid TEXT UNIQUE, name TEXT, phone TEXT, email TEXT, address TEXT, city TEXT, pincode TEXT, items TEXT, total REAL, status TEXT DEFAULT 'open', created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
/* staff accounts with limited roles (owner stays the full-access admin) */
db.exec(`CREATE TABLE IF NOT EXISTS staff (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE, name TEXT, pass_hash TEXT, role TEXT DEFAULT 'marketing', active INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);

/* ---------- first-run catalogue (same as the website) ---------- */
const count = db.prepare('SELECT COUNT(*) AS n FROM products').get().n;
if (!count) {
  const ins = db.prepare(`INSERT INTO products (id,kind,name,sku,price,mrp,size,items,stock,reorder_level,sort)
    VALUES (@id,@kind,@name,@sku,@price,@mrp,@size,@items,@stock,@reorder_level,@sort)`);
  const rows = [
    { id: 'cleanser', kind: 'product', name: 'Hydrating Silk Cleanser', sku: 'RY-CLE-70ML', price: 449, mrp: 449, size: '70 ml', items: null, stock: 140, reorder_level: 40, sort: 1 },
    { id: 'serum', kind: 'product', name: 'Radiance Revival Serum', sku: 'RY-SER-30ML', price: 899, mrp: 899, size: '30 ml', items: null, stock: 100, reorder_level: 40, sort: 2 },
    { id: 'cream', kind: 'product', name: 'Silk-Shield Ceramide Cream', sku: 'RY-CRE-50G', price: 799, mrp: 799, size: '50 g', items: null, stock: 100, reorder_level: 40, sort: 3 },
    { id: 'complete', kind: 'set', name: 'RIANYA Complete Ritual', sku: 'RY-SET-COMPLETE', price: 1899, mrp: 2147, size: null, items: '["cleanser","serum","cream"]', stock: 0, reorder_level: 0, sort: 4 },
    { id: 'radiance-duo', kind: 'set', name: 'RIANYA Cleanse & Radiance Duo', sku: 'RY-DUO-CR', price: 1249, mrp: 1348, size: null, items: '["cleanser","serum"]', stock: 0, reorder_level: 0, sort: 5 },
    { id: 'hydration-duo', kind: 'set', name: 'RIANYA Radiance & Hydration Duo', sku: 'RY-DUO-RH', price: 1599, mrp: 1698, size: null, items: '["serum","cream"]', stock: 0, reorder_level: 0, sort: 6 },
    { id: 'hydrate-duo', kind: 'set', name: 'RIANYA Cleanse & Hydrate Duo', sku: 'RY-DUO-CH', price: 1199, mrp: 1248, size: null, items: '["cleanser","cream"]', stock: 0, reorder_level: 0, sort: 7 }
  ];
  const tx = db.transaction(() => rows.forEach(r => ins.run(r)));
  tx();
  const c = db.prepare('INSERT OR IGNORE INTO coupons (code,percent,active,expires_at,note) VALUES (?,?,?,?,?)');
  c.run('RIANYALAUNCH25', 25, 1, null, 'Launch offer');
  c.run('COMEBACK10', 10, 1, null, 'Win-back');
  c.run('MISSYOU15', 15, 1, null, 'Win-back');
  c.run('GLOW15', 15, 1, '2026-12-31T23:59:00+05:30', 'Winter Glow Sale');
}

const getSetting = k => { const r = db.prepare('SELECT value FROM settings WHERE key=?').get(k); return r ? r.value : null; };
const setSetting = (k, v) => db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);

module.exports = { db, getSetting, setSetting, DATA_DIR };
