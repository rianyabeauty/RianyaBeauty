'use strict';
/* SEO: clean page addresses, per-page title / description / social tags / structured data,
   sitemap.xml and robots.txt. The website keeps working as one page app; the server only
   fills in the <head> for whichever address is opened, so Google sees a proper page. */
const fs = require('fs');
const path = require('path');
const { sql } = require('./db');
const CONTENT = require('./content');

const SITE = () => String(process.env.FRONTEND_URL || 'https://rianya.in').replace(/\/$/, '');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

/* Override cache: refreshed once per request (and once at startup) */
let _overrideCache = {};
async function refreshOverrides() { try { _overrideCache = await CONTENT.overrides(); } catch (e) { } }
refreshOverrides();

function ct(k) { const o = _overrideCache; return k in o ? o[k] : (CONTENT.SCHEMA.fields[k] || {}).d; }
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s; };

const PRODUCTS = { cleanser: 'hydrating-silk-cleanser', serum: 'radiance-revival-serum', cream: 'silk-shield-ceramide-cream' };
const SETS = { complete: 'three-product-set', 'radiance-duo': 'cleanse-radiance-duo', 'hydration-duo': 'radiance-hydration-duo', 'hydrate-duo': 'cleanse-hydrate-duo' };
/* fixed pages: route ↔ path */
const FIXED = [
  ['home', '/'], ['shop', '/shop'], ['sets', '/collections/sets'], ['skin-edit', '/skin-edit'],
  ['philosophy', '/our-philosophy'], ['story', '/our-story'], ['ingredients', '/ingredients'], ['journal', '/the-radiance-edit'],
  ['care', '/faq'], ['contact', '/contact'], ['track', '/track-order'], ['account', '/account'], ['wishlist', '/wishlist'],
  ['privacy', '/policies/privacy-policy'], ['terms', '/policies/terms-of-service'], ['shipping-policy', '/policies/shipping-policy'], ['refund-policy', '/policies/returns-and-replacements']
];
function articles() { const a = ct('ed.items'); return Array.isArray(a) ? a.map(x => ({ ...x, s: slug(x.slug || x.title) })).filter(x => x.s && x.title) : []; }
function pages() { const a = ct('pages.items'); return Array.isArray(a) ? a.map(x => ({ ...x, s: slug(x.slug || x.title) })).filter(x => x.s && x.title) : []; }

/* every route the website knows, with its clean path */
function routeMap() {
  const m = FIXED.map(([r, p]) => ({ r, p }));
  Object.entries(PRODUCTS).forEach(([id, s]) => m.push({ r: 'p-' + id, p: '/products/' + s, product: id }));
  Object.entries(SETS).forEach(([id, s]) => m.push({ r: 'b-' + id, p: '/products/' + s, set: id }));
  articles().forEach(a => m.push({ r: 'j-' + a.s, p: '/the-radiance-edit/' + a.s, article: a }));
  pages().forEach(x => m.push({ r: 'page-' + x.s, p: '/pages/' + x.s, page: x }));
  try { require('./store').customRoutes().forEach(c => m.push(c)); } catch (e) { }
  return m;
}
/* old addresses (the earlier Shopify store and short forms) move permanently to the new pages,
   so links already in Google and on Instagram keep working and pass their ranking on */
const ALIAS = {
  '/products': '/shop', '/collections': '/shop', '/collections/all': '/shop', '/collections/frontpage': '/shop', '/collections/all-products': '/shop',
  '/collections/skincare': '/shop', '/collections/sets': '/collections/sets', '/search': '/shop', '/cart': '/shop', '/checkout': '/shop',
  '/pages/our-story': '/our-story', '/pages/about': '/our-story', '/pages/about-us': '/our-story', '/pages/about-rianya': '/our-story',
  '/pages/our-philosophy': '/our-philosophy', '/pages/philosophy': '/our-philosophy', '/pages/ingredients': '/ingredients',
  '/pages/skin-edit': '/skin-edit', '/pages/contact': '/contact', '/pages/contact-us': '/contact', '/pages/faq': '/faq', '/pages/faqs': '/faq',
  '/pages/shipping-policy': '/policies/shipping-policy', '/pages/shipping': '/policies/shipping-policy',
  '/pages/returns-replacements': '/policies/returns-and-replacements', '/pages/returns': '/policies/returns-and-replacements', '/pages/refund-policy': '/policies/returns-and-replacements',
  '/policies/refund-policy': '/policies/returns-and-replacements', '/policies/shipping': '/policies/shipping-policy',
  '/pages/privacy-policy': '/policies/privacy-policy', '/pages/terms-of-service': '/policies/terms-of-service', '/pages/terms-and-conditions': '/policies/terms-of-service',
  '/pages/track-order': '/track-order', '/pages/track': '/track-order', '/apps/track': '/track-order',
  '/blogs': '/the-radiance-edit', '/blogs/news': '/the-radiance-edit', '/blogs/journal': '/the-radiance-edit', '/blogs/the-radiance-edit': '/the-radiance-edit',
  '/account/login': '/account', '/account/register': '/account', '/account/orders': '/account'
};
/* whole families of old addresses */
function aliasFor(p) {
  if (ALIAS[p]) return ALIAS[p];
  if (/^\/collections\/[^/]+\/products\/([^/]+)$/.test(p)) return '/products/' + p.split('/').pop();
  if (/^\/collections\/(sets|duos|bundles|kits|combos)/.test(p)) return '/collections/sets';
  if (/^\/collections\//.test(p)) return '/shop';
  if (/^\/blogs\//.test(p)) return '/the-radiance-edit';
  if (/^\/account\//.test(p)) return '/account';
  if (/^\/products\/[^/]+$/.test(p) && !routeMap().some(x => x.p === p)) return '/shop';
  return null;
}

async function productRow(id) {
  try { return (await sql`SELECT * FROM products WHERE id=${id}`)[0] || null; } catch (e) { return null; }
}
async function reviewStats(id) {
  try {
    const r = (await sql`SELECT COUNT(*) n, AVG(stars) a FROM reviews WHERE status='approved' AND product_id=${id}`)[0];
    return r && r.n ? { n: r.n, a: Math.round(r.a * 10) / 10 } : null;
  } catch (e) { return null; }
}
const img = s => (s ? SITE() + '/' + String(s).replace(/^\//, '') : SITE() + '/assets/img/33470e6992.jpg');
const NAMES = { cleanser: 'Hydrating Silk Cleanser', serum: 'Radiance Revival Serum', cream: 'Silk-Shield Ceramide Cream' };

/* title, description, image and structured data for one route */
async async function meta(e) {
  const brand = 'RIANYA';
  const D = { title: `${brand} | Thoughtful skincare essentials`, desc: clip(ct('hero.text') || ct('ft.desc'), 160), image: img(ct('hero.img')), ld: [] };
  const addr = String(ct('biz.addr') || '').trim(), pin = (addr.match(/\b\d{6}\b/) || [])[0];
  const phone = String(ct('ct.phone') || '').replace(/[^\d+]/g, '');
  const org = { '@context': 'https://schema.org', '@type': 'Organization', name: ct('biz.name') || 'RIANYA Beauty and Lifestyle', alternateName: ['RIANYA', 'Rianya Beauty & Lifestyle', 'RIANYA Beauty and Lifestyle'], url: SITE(), logo: SITE() + '/mail/logo.png', image: img(ct('hero.img')),
    email: ct('ct.email') || undefined, telephone: phone ? (phone.startsWith('+') ? phone : '+91' + phone.slice(-10)) : undefined,
    address: addr ? { '@type': 'PostalAddress', streetAddress: addr, postalCode: pin, addressRegion: /gujarat/i.test(addr) ? 'Gujarat' : undefined, addressCountry: 'IN' } : undefined,
    sameAs: [ct('ft.ig'), ct('ft.fb'), ct('ft.yt'), ct('ft.li')].filter(x => /^https:\/\//.test(x || '')) };
  const T = (t, d, extra = {}) => ({ ...D, title: `${t} | ${brand}`, desc: clip(d, 160), ...extra });
  switch (e.r) {
    case 'home': return { ...D, title: 'RIANYA Beauty & Lifestyle | Thoughtful Skincare Essentials', desc: "Shop RIANYA's Hydrating Silk Cleanser, Radiance Revival Serum and Silk-Shield Ceramide Cream. Fragrance-free, ingredient-transparent everyday skincare.", ld: [org, { '@context': 'https://schema.org', '@type': 'WebSite', name: 'RIANYA Beauty & Lifestyle', alternateName: 'RIANYA', url: SITE() + '/' }] };
    case 'shop': return T('Shop skincare essentials', ct('shop.text'));
    case 'sets': return T('Skincare sets & duos', ct('sets.text'));
    case 'skin-edit': return T('The Skin Edit: find your starting point', ct('q.text'));
    case 'philosophy': return T('Our philosophy', ct('pp.text'), { image: img(ct('pp.img')) });
    case 'story': return T('Our story', ct('st.text'), { image: img(ct('st.img')) });
    case 'ingredients': return T('Ingredients, with purpose', ct('ing.text'));
    case 'journal': return T('The Radiance Edit: skincare notes', ct('ed.text'));
    case 'care': {
      const faq = (ct('faq.items') || []).filter(x => x.q && x.a);
      return T('Frequently asked questions', 'Answers about RIANYA products, ingredients, orders, shipping, tracking, returns and replacements.', { ld: faq.length ? [{ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map(x => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } })) }] : [] });
    }
    case 'contact': return T('Contact us', ct('ct.text'));
    case 'track': return T('Track your order', ct('tr.text'));
    case 'account': return T('Your account', 'Log in to see your RIANYA orders and check out faster.', { noindex: true });
    case 'wishlist': return T('Wishlist', 'Your saved RIANYA products.', { noindex: true });
    case 'privacy': return T('Privacy policy', 'How RIANYA collects, uses and protects your personal information.');
    case 'terms': return T('Terms of service', 'The terms for using rianya.in and ordering from RIANYA.');
    case 'shipping-policy': return T('Shipping policy', 'Dispatch times, delivery times, shipping charges and order tracking for RIANYA orders across India.');
    case 'refund-policy': return T('Returns & replacements', 'RIANYA policy on damaged or wrong items, cancellations and refunds.');
  }
  if (e.product) {
    const id = e.product, p = await productRow(id);
    let cc = {}; if (p && p.custom) { try { cc = JSON.parse(p.content || '{}'); } catch (x) { } }
    const name = NAMES[id] || (p && p.name) || id;
    const imgs = (cc.imgs && cc.imgs.length) ? cc.imgs : (Array.isArray(ct(`p.${id}.imgs`)) ? ct(`p.${id}.imgs`) : []);
    const shortT = cc.short || ct(`p.${id}.short`) || '', concernT = cc.concern || ct(`p.${id}.concern`) || '', aboutT = cc.about || ct(`p.${id}.about`) || '';
    const rs = await reviewStats(id), desc = `${shortT} ${concernT}`.trim();
    const ld = { '@context': 'https://schema.org', '@type': 'Product', name: `${brand} ${name}`, description: aboutT || desc, brand: { '@type': 'Brand', name: brand }, sku: (p && p.sku) || id, image: imgs.slice(0, 5).map(img),
      offers: p ? { '@type': 'Offer', url: SITE() + e.p, priceCurrency: 'INR', price: String(p.price), availability: (p.stock || 0) > 0 && p.active !== 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock', itemCondition: 'https://schema.org/NewCondition' } : undefined };
    if (rs) ld.aggregateRating = { '@type': 'AggregateRating', ratingValue: String(rs.a), reviewCount: String(rs.n) };
    return T(`${name}${p && p.size ? ' ' + p.size : ''}`, desc, { image: img(imgs[0]), type: 'product', ld: [ld, { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Shop', item: SITE() + '/shop' }, { '@type': 'ListItem', position: 2, name, item: SITE() + e.p }] }] });
  }
  if (e.set) {
    const id = e.set, p = await productRow(id), name = ct(`b.${id}.name`) || id;
    let inStock = false;
    try {
      const itemIds = JSON.parse(p && p.items || '[]');
      const stocks = await Promise.all(itemIds.map(i => productRow(i)));
      inStock = p && p.active !== 0 && stocks.every(r => ((r || {}).stock || 0) > 0);
    } catch (x) { }
    return T(name, ct(`b.${id}.desc`), { image: img(ct(`b.${id}.img`)), type: 'product', ld: p ? [{ '@context': 'https://schema.org', '@type': 'Product', name: `${brand} ${name}`, description: ct(`b.${id}.desc`), brand: { '@type': 'Brand', name: brand }, sku: id, image: [img(ct(`b.${id}.img`))], offers: { '@type': 'Offer', url: SITE() + e.p, priceCurrency: 'INR', price: String(p.price), availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' } }] : [] });
  }
  if (e.article) { const a = e.article; return T(a.title, a.intro || a.body, { image: img(a.img), type: 'article', ld: [{ '@context': 'https://schema.org', '@type': 'Article', headline: a.title, description: clip(a.intro || a.body, 200), image: [img(a.img)], author: { '@type': 'Organization', name: brand }, publisher: { '@type': 'Organization', name: brand, logo: { '@type': 'ImageObject', url: SITE() + '/mail/logo.png' } }, mainEntityOfPage: SITE() + e.p }] }); }
  if (e.page) { const x = e.page; return T(x.title, x.intro || x.body, { image: img(x.img) }); }
  return D;
}

let TPL = null, TPL_AT = 0;
function template(siteDir) {
  const f = path.join(siteDir, 'index.html'), st = fs.statSync(f);
  if (!TPL || st.mtimeMs !== TPL_AT) { TPL = fs.readFileSync(f, 'utf8'); TPL_AT = st.mtimeMs; }
  return TPL;
}

async function headFor(e, m) {
  const url = SITE() + e.p;
  const ld = (m.ld || []).map(x => `<script type="application/ld+json">${JSON.stringify(x).replace(/</g, '\\u003c')}</script>`).join('\n');
  const gv = (String(ct('seo.gverify') || '').match(/content=["']([^"']+)/) || [null, ct('seo.gverify')])[1];
  const gvTag = gv && /^[A-Za-z0-9_-]{10,100}$/.test(String(gv).trim()) ? `<meta name="google-site-verification" content="${String(gv).trim()}">\n` : '';
  const fdv = (String(ct('meta.dv') || '').match(/content=["']([^"']+)/) || [null, ct('meta.dv')])[1];
  const fdvTag = fdv && /^[A-Za-z0-9]{10,60}$/.test(String(fdv).trim()) ? `<meta name="facebook-domain-verification" content="${String(fdv).trim()}">\n` : '';

  let customScript = '';
  try {
    const cp = await (await (async () => { try { return await require('./store').customForStore(); } catch(e) { return { products: [], content: {} }; } })());
    customScript = `window.RIANYA_CUSTOM=${JSON.stringify(cp.products).replace(/</g, '\\u003c')};window.RIANYA_CUSTOM_CONTENT=${JSON.stringify(cp.content).replace(/</g, '\\u003c')};`;
  } catch (e) { }

  return `<base href="/">
${gvTag}${fdvTag}<title>${esc(m.title)}</title>
<meta name="description" content="${esc(m.desc)}">
<link rel="canonical" href="${esc(url)}">
${m.noindex ? '<meta name="robots" content="noindex,follow">' : ''}
<meta property="og:site_name" content="RIANYA"><meta property="og:type" content="${m.type === 'article' ? 'article' : m.type === 'product' ? 'product' : 'website'}">
<meta property="og:title" content="${esc(m.title)}"><meta property="og:description" content="${esc(m.desc)}"><meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(m.image)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(m.title)}"><meta name="twitter:description" content="${esc(m.desc)}"><meta name="twitter:image" content="${esc(m.image)}">
<script>window.RIANYA_PIXEL=${JSON.stringify(String(ct('meta.pixel') || '').replace(/\D/g, ''))};window.RIANYA_PAGE=${JSON.stringify({ route: e.r, path: e.p, title: m.title, desc: m.desc }).replace(/</g, '\\u003c')};window.RIANYA_PATHS=${JSON.stringify(Object.fromEntries(routeMap().map(x => [x.r, x.p]))).replace(/</g, '\\u003c')};${customScript}</script>
${ld}`;
}

async function render(siteDir, e) {
  const m = await meta(e);
  let h = template(siteDir);
  h = h.replace(/<title>[\s\S]*?<\/title>/i, '').replace(/<meta\s+name=["']description["'][^>]*>/gi, '');
  const H = await headFor(e, m);
  return /<head>/i.test(h) ? h.replace(/<head>/i, '<head>\n' + H) : h.replace(/<html[^>]*>/i, x => x + '\n' + H);
}

/* express middleware: serve the site with the right <head> for clean addresses */
function middleware(siteDir) {
  return async (req, res, next) => { return (async () => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let p = decodeURIComponent(req.path).replace(/\/+$/, '') || '/';
    if (p === '/index.html') p = '/';
    const to = aliasFor(p); if (to && to !== p) return res.redirect(301, to);

    /* Refresh content overrides once per request so ct() is current */
    await refreshOverrides();

    const e = routeMap().find(x => x.p === p);
    if (!e) return next();
    try { res.set('Cache-Control', 'no-cache'); res.type('html').send(await render(siteDir, e)); } catch (err) { next(err); }
  })().catch(next); };
/* unknown addresses: friendly page that still loads the website, with a real 404 status */
function notFound(siteDir) {
  return async (req, res, next) => { return (async () => {
    if (req.method !== 'GET' || req.path.startsWith('/api') || /\.[a-z0-9]{2,5}$/i.test(req.path)) return next();
    try {
      await refreshOverrides();
      const html = await render(siteDir, { r: 'home', p: '/' });
      res.status(404).type('html').send(html.replace('<link rel="canonical"', '<meta name="robots" content="noindex"><link rel="canonical"'));
    } catch (err) { next(err); }
  })().catch(next); };
function sitemap() {
  const skip = new Set(['account', 'wishlist', 'track']);
  const pri = r => r === 'home' ? '1.0' : /^[pb]-/.test(r) ? '0.9' : ['shop', 'sets', 'skin-edit'].includes(r) ? '0.8' : '0.6';
  const today = new Date().toISOString().slice(0, 10);
  const urls = routeMap().filter(x => !skip.has(x.r)).map(x => `  <url><loc>${esc(SITE() + x.p)}</loc><lastmod>${today}</lastmod><priority>${pri(x.r)}</priority></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
const robots = () => `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\nDisallow: /account\nDisallow: /wishlist\n\nSitemap: ${SITE()}/sitemap.xml\n`;

module.exports = { middleware, notFound, sitemap, robots, routeMap, meta };
