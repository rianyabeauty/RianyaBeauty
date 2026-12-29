'use strict';
/* PostgreSQL (Neon) database layer.
   Replaces better-sqlite3. All queries are now async.
   Set DATABASE_URL in .env to your Neon connection string. */
const { neon, neonConfig, types } = require('@neondatabase/serverless');
const ws = require('ws');

neonConfig.webSocketConstructor = ws;

/* COUNT() and SUM(integer) are BIGINT, which the driver returns as strings. Read them as numbers. */
types.setTypeParser(20, Number);

if (!process.env.DATABASE_URL) {
  console.error('ERROR: DATABASE_URL environment variable is not set.');
  console.error('Get your Neon connection string from https://neon.tech and add it to .env');
}

const sql = neon(process.env.DATABASE_URL || 'postgresql://localhost/rianya');

/* ---------- helper: run multiple statements in sequence ---------- */
async function exec(statement) {
  const stmts = statement.split(';').map(s => s.trim()).filter(s => s.length > 0);
  for (const s of stmts) {
    await sql.query(s);
  }
}

/* ---------- schema (runs on startup) ---------- */
/* Raise this number whenever the schema below changes, so existing databases run it again. */
const SCHEMA_V = '2';
async function initSchema() { try {
  await sql`
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('product','set')),
      name TEXT NOT NULL,
      sku TEXT,
      price INTEGER NOT NULL,
      mrp INTEGER,
      size TEXT,
      items TEXT,
      stock INTEGER DEFAULT 0,
      reorder_level INTEGER DEFAULT 30,
      active INTEGER NOT NULL DEFAULT 1,
      sort INTEGER DEFAULT 0,
      updated_at TEXT DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
      route TEXT,
      cat TEXT,
      content TEXT,
      custom INTEGER DEFAULT 0,
      cost REAL DEFAULT 0
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS coupons (
      code TEXT PRIMARY KEY,
      percent REAL NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      expires_at TEXT,
      note TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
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
      stock_deducted INTEGER NOT NULL DEFAULT 0,
      meta_ctx TEXT,
      state TEXT,
      account_id INTEGER,
      tracking_url TEXT
    )`;
  await sql`CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_orders_cf ON orders(cf_order_id)`;
  await sql`
    CREATE TABLE IF NOT EXISTS order_events (
      id SERIAL PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      at TEXT NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
      status TEXT NOT NULL,
      note TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS stock_moves (
      id SERIAL PRIMARY KEY,
      at TEXT NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
      product_id TEXT NOT NULL,
      qty INTEGER NOT NULL,
      reason TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS messages (
      id SERIAL PRIMARY KEY,
      at TEXT NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
      name TEXT, email TEXT, order_ref TEXT, message TEXT,
      handled INTEGER NOT NULL DEFAULT 0
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS subscribers (
      email TEXT PRIMARY KEY,
      at TEXT NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
      source TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS webhook_log (
      id SERIAL PRIMARY KEY,
      at TEXT NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
      idempotency_key TEXT UNIQUE,
      type TEXT, body TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS events (
      id SERIAL PRIMARY KEY,
      at TEXT NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
      sid TEXT NOT NULL,
      type TEXT NOT NULL,
      product TEXT,
      path TEXT,
      ref TEXT,
      utm_source TEXT, utm_medium TEXT, utm_campaign TEXT,
      device TEXT,
      ip TEXT,
      country TEXT,
      city TEXT
    )`;
  await sql`ALTER TABLE events ADD COLUMN IF NOT EXISTS utm_content TEXT`;
  await sql`ALTER TABLE events ADD COLUMN IF NOT EXISTS utm_term TEXT`;
  await sql`CREATE INDEX IF NOT EXISTS idx_events_at ON events(at)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_events_sid ON events(sid)`;
  await sql`
    CREATE TABLE IF NOT EXISTS geo (
      ip TEXT PRIMARY KEY,
      country TEXT,
      region TEXT,
      city TEXT,
      at TEXT DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS draft_checkouts (
      id SERIAL PRIMARY KEY,
      sid TEXT UNIQUE,
      name TEXT, phone TEXT, email TEXT,
      address TEXT, city TEXT, pincode TEXT,
      items TEXT, total REAL,
      status TEXT DEFAULT 'open',
      created_at TEXT DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
      updated_at TEXT DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS staff (
      id SERIAL PRIMARY KEY,
      email TEXT UNIQUE,
      name TEXT,
      pass_hash TEXT,
      role TEXT DEFAULT 'marketing',
      active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS meta_events (
      id SERIAL PRIMARY KEY,
      at TEXT NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
      order_id TEXT, event TEXT NOT NULL, ok INTEGER NOT NULL, info TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS expenses (
      id SERIAL PRIMARY KEY,
      day TEXT NOT NULL,
      category TEXT NOT NULL,
      amount REAL NOT NULL,
      note TEXT,
      paid_via TEXT,
      created_at TEXT NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT
    )`;
  await sql`CREATE INDEX IF NOT EXISTS idx_expenses_day ON expenses(day)`;
  await sql`
    CREATE TABLE IF NOT EXISTS wa_log (
      id SERIAL PRIMARY KEY,
      at TEXT NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
      day TEXT, recipient TEXT, ok INTEGER, info TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS accounts (
      id SERIAL PRIMARY KEY,
      phone TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      email TEXT,
      pass_hash TEXT NOT NULL,
      sess_v INTEGER NOT NULL DEFAULT 1,
      address TEXT, city TEXT, pincode TEXT,
      fail_count INTEGER NOT NULL DEFAULT 0,
      lock_until BIGINT NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
      last_login TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS reviews (
      id SERIAL PRIMARY KEY,
      at TEXT NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
      order_id TEXT,
      product TEXT,
      stars INTEGER,
      text TEXT,
      name TEXT,
      city TEXT,
      status TEXT DEFAULT 'pending',
      admin_note TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS email_log (
      id SERIAL PRIMARY KEY,
      order_id TEXT,
      kind TEXT NOT NULL,
      to_addr TEXT NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      at TEXT DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS invoices (
      id SERIAL PRIMARY KEY,
      order_id TEXT UNIQUE NOT NULL,
      number TEXT NOT NULL UNIQUE,
      fy TEXT NOT NULL,
      seq INTEGER NOT NULL
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS courier_track (
      order_id TEXT PRIMARY KEY,
      awb TEXT, status TEXT, status_type TEXT, location TEXT, status_at TEXT,
      instructions TEXT, scans TEXT, checked_at BIGINT, error TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS courier_sync_log (
      id SERIAL PRIMARY KEY,
      at TEXT DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
      checked INTEGER, changed INTEGER, info TEXT
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS courier_bookings (
      id SERIAL PRIMARY KEY,
      at TEXT NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
      order_id TEXT, kind TEXT NOT NULL, ok INTEGER NOT NULL, waybill TEXT, info TEXT
    )`;

  await setSetting('schema_v', SCHEMA_V); // only reached when every statement above succeeded
  } catch(e) { if (!e.message.includes('already exists')) throw e; } console.log('  Database schema ready (Neon PostgreSQL)');
}

/* ---------- seed first-run catalogue ---------- */
async function seedCatalogue() {
  const rows = await sql`SELECT COUNT(*) n FROM products`;
  if (parseInt(rows[0].n) > 0) return;

  const products = [
    { id: 'cleanser', kind: 'product', name: 'Hydrating Silk Cleanser', sku: 'RY-CLE-70ML', price: 449, mrp: 449, size: '70 ml', items: null, stock: 140, reorder_level: 40, sort: 1 },
    { id: 'serum', kind: 'product', name: 'Radiance Revival Serum', sku: 'RY-SER-30ML', price: 899, mrp: 899, size: '30 ml', items: null, stock: 100, reorder_level: 40, sort: 2 },
    { id: 'cream', kind: 'product', name: 'Silk-Shield Ceramide Cream', sku: 'RY-CRE-50G', price: 799, mrp: 799, size: '50 g', items: null, stock: 100, reorder_level: 40, sort: 3 },
    { id: 'complete', kind: 'set', name: 'RIANYA Complete Ritual', sku: 'RY-SET-COMPLETE', price: 1899, mrp: 2147, size: null, items: '["cleanser","serum","cream"]', stock: 0, reorder_level: 0, sort: 4 },
    { id: 'radiance-duo', kind: 'set', name: 'RIANYA Cleanse & Radiance Duo', sku: 'RY-DUO-CR', price: 1249, mrp: 1348, size: null, items: '["cleanser","serum"]', stock: 0, reorder_level: 0, sort: 5 },
    { id: 'hydration-duo', kind: 'set', name: 'RIANYA Radiance & Hydration Duo', sku: 'RY-DUO-RH', price: 1599, mrp: 1698, size: null, items: '["serum","cream"]', stock: 0, reorder_level: 0, sort: 6 },
    { id: 'hydrate-duo', kind: 'set', name: 'RIANYA Cleanse & Hydrate Duo', sku: 'RY-DUO-CH', price: 1199, mrp: 1248, size: null, items: '["cleanser","cream"]', stock: 0, reorder_level: 0, sort: 7 }
  ];
  for (const p of products) {
    await sql`INSERT INTO products (id,kind,name,sku,price,mrp,size,items,stock,reorder_level,sort)
      VALUES (${p.id},${p.kind},${p.name},${p.sku},${p.price},${p.mrp},${p.size},${p.items},${p.stock},${p.reorder_level},${p.sort})
      ON CONFLICT (id) DO NOTHING`;
  }
  const coupons = [
    { code: 'RIANYALAUNCH25', percent: 25, active: 1, expires_at: null, note: 'Launch offer' },
    { code: 'COMEBACK10', percent: 10, active: 1, expires_at: null, note: 'Win-back' },
    { code: 'MISSYOU15', percent: 15, active: 1, expires_at: null, note: 'Win-back' },
    { code: 'GLOW15', percent: 15, active: 1, expires_at: '2026-12-31T23:59:00+05:30', note: 'Winter Glow Sale' }
  ];
  for (const c of coupons) {
    await sql`INSERT INTO coupons (code,percent,active,expires_at,note) VALUES (${c.code},${c.percent},${c.active},${c.expires_at},${c.note}) ON CONFLICT (code) DO NOTHING`;
  }
  console.log('  Catalogue seeded.');
}

/* ---------- settings helpers ---------- */
async function getSetting(k) {
  const r = await sql`SELECT value FROM settings WHERE key=${k}`;
  return r.length ? r[0].value : null;
}
async function setSetting(k, v) {
  await sql`INSERT INTO settings (key,value) VALUES (${k},${v}) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`;
}

/* ---------- startup ---------- */
let _ready = false;
async function ensureReady() {
  if (_ready) return;
  /* one quick check instead of ~35 statements on every cold start */
  let v = null; try { v = await getSetting('schema_v'); } catch (e) { /* new database: no settings table yet */ }
  if (v !== SCHEMA_V) await initSchema();
  await seedCatalogue();
  _ready = true;
}

/* Export sql query function and helpers */
module.exports = { sql, getSetting, setSetting, ensureReady, DATA_DIR: process.env.DATA_DIR || '.' };
