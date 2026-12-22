'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const { ensureAdmin } = require('./auth');
const { ensureReady } = require('./db');
const CF = require('./cashfree');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));

/* CORS: only the website domains in ALLOWED_ORIGINS may call the API */
const origins = String(process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
app.use('/api', cors({ origin: (o, cb) => cb(null, !o || origins.includes(o) || origins.includes('*')), credentials: false }));

/* Every request waits for the database setup. If it fails, the next request tries again. */
let booting = null;
const boot = () => booting || (booting = (async () => { await ensureReady(); await ensureAdmin(); })().catch(e => { booting = null; throw e; }));
app.use((req, res, next) => { boot().then(() => next(), next); });

/* JSON body for everything except the Cashfree webhook (that needs the raw body) */
const JSON_BIG = { '/api/admin/content/upload': '8mb', '/api/admin/content': '2mb' };
app.use((req, res, next) => (req.path === '/api/payments/webhook' ? next() : express.json({ limit: JSON_BIG[req.path] || '200kb' })(req, res, next)));

app.use('/api/', rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false }));
app.use('/api/admin/login', rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, message: { error: 'Too many login attempts. Try again in 15 minutes.' } }));
app.use(['/api/account/login', '/api/account/register', '/api/account/password', '/api/account/claim'], rateLimit({ windowMs: 15 * 60 * 1000, limit: 25, message: { error: 'Too many attempts. Please wait 15 minutes and try again.' } }));
const rvLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, message: { error: 'Too many attempts. Please wait 15 minutes and try again.' } });
app.use('/api/reviews', (req, res, next) => req.method === 'GET' ? next() : rvLimit(req, res, next));
app.use(['/api/orders', '/api/contact', '/api/subscribe', '/api/track'], rateLimit({ windowMs: 10 * 60 * 1000, limit: 40, message: { error: 'Too many requests. Please wait a few minutes.' } }));

app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));
app.use('/api', require('./routes/public'));
app.use('/api/admin', require('./routes/admin'));

/* Website content: editable defaults for the website and the admin (version in ?v= keeps the CDN fresh) */
const CONTENT = require('./content');
const CONTENT_JS = 'window.RIANYA_CONTENT_SCHEMA=' + JSON.stringify({ v: CONTENT.SCHEMA.v, groups: CONTENT.SCHEMA.groups }).replace(/</g, '\\u003c') + ';';
app.get('/content.js', (req, res) => { res.type('application/javascript').set('Cache-Control', 'public, max-age=300').send(CONTENT_JS); });
app.use('/media', express.static(CONTENT.MEDIA_DIR, { maxAge: '365d', immutable: true, fallthrough: false }));

/* logo used inside customer emails: email apps load it from their own servers */
app.get('/mail/logo.png', (req, res) => { res.set('Cross-Origin-Resource-Policy', 'cross-origin'); res.set('Cache-Control', 'public, max-age=604800'); res.sendFile(path.join(__dirname, '..', 'public', 'admin', 'logo.png')); });

/* scheduled jobs also run on normal traffic, because the host may restart the app often */
let lastJobs = 0;
app.use((req, res, next) => {
  const now = Date.now();
  if (now - lastJobs > 60000) {
    lastJobs = now;
    const { later } = require('./background');
    later(() => require('./whatsapp').tick(), 'Daily WhatsApp report');
    later(() => require('./delhivery').maybeSync(), 'Delhivery sync');
  }
  next();
});

/* Admin panel */
app.use('/admin', express.static(path.join(__dirname, '..', 'public', 'admin')));

const siteDir = [
  path.join(__dirname, '..', 'public', 'site'),
  path.join('/var/task', 'public', 'site'),
  path.join(__dirname, '..', '..', 'rianya-frontend')
].find(d => { try { return fs.existsSync(path.join(d, 'index.html')); } catch(e) { return false; } });
console.log('  Site dir:', siteDir || 'not found');
if (siteDir) {
  const SEO = require('./seo');
  app.get('/meta-catalog.csv', async (req, res) => { try { res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'public, max-age=900' }).send(await require('./meta').catalogCSV()); } catch (e) { console.error('catalog', e.message); res.status(500).send('error'); } });
  app.get('/sitemap.xml', async (req, res, next) => { try { const xml = await SEO.sitemap(); res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(xml); } catch (e) { next(e); } });
  app.get('/robots.txt', (req, res) => res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(SEO.robots()));
  app.use(SEO.middleware(siteDir));
  app.use(express.static(siteDir, { extensions: ['html'], index: false }));
  app.use(SEO.notFound(siteDir));
}

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.status && !String(err.message).startsWith('Cashfree:') ? err.message : status === 400 ? 'Invalid request.' : 'Something went wrong. Please try again.' });
});

const PORT = Number(process.env.PORT) || 4000;

async function start() {
  await boot();
  app.listen(PORT, () => {
    try { require('./whatsapp').start(); } catch (e) { console.error('WhatsApp scheduler not started:', e.message); }
    try { require('./delhivery').start(); } catch (e) { console.error('Delhivery tracking not started:', e.message); }
    console.log(`\n  RIANYA backend chal raha hai:  http://localhost:${PORT}`);
    console.log(`  Admin panel:                   http://localhost:${PORT}/admin`);
    if (siteDir) console.log(`  Website:                       http://localhost:${PORT}/   (${siteDir})`);
    console.log(`  Payments: ${CF.isMock() ? 'DEMO mode (PAYMENT_MOCK=true, no real money)' : CF.configured() ? 'Cashfree ' + CF.mode() : 'Cashfree keys missing (.env) - only COD will work'}\n`);
  });
}
/* `npm start` opens a port. Vercel loads this file as a module and needs the app exported straight away. */
if (require.main === module) start().catch(e => { console.error('Startup failed:', e); process.exit(1); });

module.exports = app;
