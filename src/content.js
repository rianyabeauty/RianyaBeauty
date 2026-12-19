'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { sql, DATA_DIR } = require('./db');
const SCHEMA = require('./content-schema');

/* Create content tables */
async function initContentTables() {
  await sql`CREATE TABLE IF NOT EXISTS site_content (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
    updated_by TEXT
  )`;
  await sql`CREATE TABLE IF NOT EXISTS site_content_log (
    id SERIAL PRIMARY KEY,
    key TEXT NOT NULL,
    old_value TEXT,
    new_value TEXT,
    at TEXT DEFAULT (NOW() AT TIME ZONE 'UTC')::TEXT,
    by TEXT
  )`;
}
/* Run once on startup */
let _contentReady = false;
async function ensureContentTables() {
  if (_contentReady) return;
  await initContentTables();
  _contentReady = true;
}

const MEDIA_DIR = path.join(DATA_DIR, 'media');
try { fs.mkdirSync(MEDIA_DIR, { recursive: true }); } catch (e) { }

const IMG_RE = /^(assets\/img\/[a-f0-9]{10}\.jpg|\/media\/[a-f0-9]{20}\.(jpg|png|webp))$/;
const URL_RE = /^https:\/\/[^\s"'<>]{3,400}$/;
const strip = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\r\n?/g, '\n').slice(0, max);

function bad(msg) { const e = new Error(msg); e.status = 400; return e; }

function clean(f, v, label) {
  const L = label || f.label;
  switch (f.t) {
    case 'text': if (typeof v !== 'string') throw bad(`${L}: text expected`); if (v.includes('\n')) v = v.replace(/\n+/g, ' '); return strip(v, f.max || 200).trim();
    case 'area': if (typeof v !== 'string') throw bad(`${L}: text expected`); return strip(v, f.max || 4000).trim();
    case 'select': { const x = String(v == null ? '' : v).trim(); if (x && !(f.o || []).includes(x)) throw bad(`${L}: choose one of the options`); return x; }
    case 'bool': return v === true || v === 'true' || v === 1;
    case 'url': { const s = String(v || '').trim(); if (s && !URL_RE.test(s)) throw bad(`${L}: link must start with https://`); return s; }
    case 'img': { const s = String(v || '').trim(); if (s && !IMG_RE.test(s)) throw bad(`${L}: choose a photo from the photo picker`); return s; }
    case 'imgs': { if (!Array.isArray(v)) throw bad(`${L}: list expected`); const a = v.map(x => clean({ t: 'img' }, x, L)).filter(Boolean); if (a.length > (f.max || 8)) throw bad(`${L}: max ${f.max || 8} photos`); return a; }
    case 'lines': { if (!Array.isArray(v)) throw bad(`${L}: list expected`); const a = v.map(x => strip(x, 300).replace(/\n+/g, ' ').trim()).filter(Boolean); if (a.length > (f.max || 20)) throw bad(`${L}: max ${f.max || 20} lines`); return a; }
    case 'rows': {
      if (!Array.isArray(v)) throw bad(`${L}: list expected`);
      if (v.length > (f.max || 40)) throw bad(`${L}: max ${f.max || 40} items`);
      return v.map((row, i) => {
        if (!row || typeof row !== 'object') throw bad(`${L}: item ${i + 1} is not valid`);
        const o = {};
        f.cols.forEach(c => { const raw = row[c.k]; o[c.k] = clean({ t: c.t || 'text', max: c.max || 200, o: c.o }, raw == null ? (c.t === 'bool' ? false : '') : raw, `${L} · item ${i + 1} · ${c.l}`); });
        return o;
      }).filter(o => Object.values(o).some(x => x !== '' && x !== false));
    }
    default: throw bad('Unknown field');
  }
}

async function overrides() {
  await ensureContentTables();
  const rows = await sql`SELECT key, value FROM site_content`;
  const out = {};
  rows.forEach(r => { if (SCHEMA.fields[r.key]) { try { out[r.key] = JSON.parse(r.value); } catch (e) { } } });
  return out;
}

async function meta() {
  await ensureContentTables();
  return await sql`SELECT key, updated_at, updated_by FROM site_content`;
}

async function save(values, by) {
  await ensureContentTables();
  if (!values || typeof values !== 'object') throw bad('Nothing to save.');
  const keys = Object.keys(values);
  if (!keys.length) throw bad('Nothing to save.');
  if (keys.length > 200) throw bad('Too many changes at once.');
  const ready = keys.map(k => {
    const f = SCHEMA.fields[k]; if (!f) throw bad('Unknown field: ' + String(k).slice(0, 40));
    if (values[k] === null) return [k, null];
    const v = clean(f, values[k]);
    return [k, JSON.stringify(v) === JSON.stringify(f.d) ? null : JSON.stringify(v)];
  });
  let changed = 0;
  for (const [k, v] of ready) {
    const existing = await sql`SELECT value FROM site_content WHERE key=${k}`;
    const ov = existing.length ? existing[0].value : null;
    if (ov === v) continue;
    if (v === null) {
      await sql`DELETE FROM site_content WHERE key=${k}`;
    } else {
      await sql`INSERT INTO site_content (key,value,updated_at,updated_by) VALUES (${k},${v},(NOW() AT TIME ZONE 'UTC')::TEXT,${by || ''})
        ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=EXCLUDED.updated_at, updated_by=EXCLUDED.updated_by`;
    }
    await sql`INSERT INTO site_content_log (key,old_value,new_value,by) VALUES (${k},${ov},${v},${by || ''})`;
    changed++;
  }
  await sql`DELETE FROM site_content_log WHERE id NOT IN (SELECT id FROM site_content_log ORDER BY id DESC LIMIT 2000)`;
  return changed;
}

async function history(limit = 60) {
  await ensureContentTables();
  const rows = await sql`SELECT id, key, at, by, (old_value IS NULL) AS was_default, (new_value IS NULL) AS now_default FROM site_content_log ORDER BY id DESC LIMIT ${Math.min(200, limit)}`;
  return rows.map(r => ({ ...r, label: (SCHEMA.fields[r.key] || {}).label || r.key, group: (SCHEMA.groups.find(g => g.fields.some(f => f.k === r.key)) || {}).title || '' }));
}

async function undo(id, by) {
  await ensureContentTables();
  const rows = await sql`SELECT * FROM site_content_log WHERE id=${id}`;
  if (!rows.length) throw bad('Change not found.');
  const r = rows[0];
  return save({ [r.key]: r.old_value === null ? null : JSON.parse(r.old_value) }, by);
}

const SIGS = [['jpg', b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff], ['png', b => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))], ['webp', b => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP']];
function upload(dataUrl) {
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw bad('Please choose a JPG, PNG or WEBP photo.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 200) throw bad('Photo is empty.');
  if (buf.length > 5 * 1024 * 1024) throw bad('Photo is too large (max 5 MB).');
  const sig = SIGS.find(([, ok]) => ok(buf)); if (!sig) throw bad('This file is not a valid photo.');
  const name = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 20) + '.' + sig[0];
  const p = path.join(MEDIA_DIR, name);
  if (!fs.existsSync(p)) fs.writeFileSync(p, buf);
  return '/media/' + name;
}
function mediaList() {
  try {
    return fs.readdirSync(MEDIA_DIR).filter(f => /^[a-f0-9]{20}\.(jpg|png|webp)$/.test(f))
      .map(f => ({ src: '/media/' + f, t: fs.statSync(path.join(MEDIA_DIR, f)).mtimeMs })).sort((a, b) => b.t - a.t).map(x => x.src);
  } catch (e) { return []; }
}

module.exports = { SCHEMA, MEDIA_DIR, overrides, meta, save, history, undo, upload, mediaList };
