# RIANYA website: code handover

Live site: https://rianya.in · Admin: https://rianya.in/admin
Hosting: Hostinger "Web App" (Node.js), deployed by uploading a zip of this folder.

## What is in this folder

| Path | What it is |
|---|---|
| `src/server.js` | Express server: website, admin, API, security headers, background jobs |
| `src/routes/public.js` | Customer API: products, orders, payment status, tracking, accounts, reviews, invoices |
| `src/routes/admin.js` | Admin API (login required) |
| `src/db.js` | SQLite database (better-sqlite3); tables are created on start |
| `src/store.js` | Catalogue, prices, stock, cart totals, shipping and COD rules |
| `src/cashfree.js` | Cashfree payment gateway |
| `src/mailer.js` | Customer emails (order confirmation with GST invoice PDF, dispatch) through Resend |
| `src/invoice.js` | GST tax invoice PDF (pdfkit), numbered per financial year: `RY/26-27/0001` |
| `src/delhivery.js` | Delhivery live tracking (auto-updates order status) |
| `src/dlvbook.js` | Delhivery booking from admin: create shipment (AWB), label, pickup, cancel |
| `src/reviews.js` | Customer reviews (verified by order ID + mobile, approved by admin) |
| `src/accounts.js` | Customer login (mobile + password) |
| `src/content.js`, `src/content-schema.js` | Editable website text and photos ("Website content" in admin) |
| `src/seo.js` | Clean page addresses, titles/descriptions, structured data, sitemap.xml, robots.txt, redirects from the old Shopify addresses |
| `src/reports.js`, `src/whatsapp.js` | Admin reports and the daily WhatsApp report |
| `public/site/index.html` | The storefront (single-page app). **Built file, see below** |
| `public/admin/` | Admin panel (plain HTML/CSS/JS) |
| `assets/fonts/` | Poppins (SIL Open Font License), used in the invoice PDF |
| `dev/storefront/` | Source of the current storefront design and the build script |

## Run locally

Needs Node.js 20.

```
cp .env.example .env      # fill in values (see comments in the file)
npm install
npm start                 # http://localhost:4000 and /admin
```

For local testing without real payments or emails set `PAYMENT_MOCK=true` and `MAIL_TRANSPORT=file`.

## Changing the storefront design

`public/site/index.html` is generated. Do not edit it by hand.

1. Edit `dev/storefront/layer.js` (views and behaviour) or `dev/storefront/layer.css` (styles).
2. Run `python3 dev/storefront/build.py`. It combines `base-index.html` with the layer and writes `public/site/index.html`.
3. Check the page locally, then deploy.

Text and photos can usually be changed without code from admin → Website content.

## Deploying to Hostinger

1. Zip the contents of this folder (without `node_modules`, `.env` and `data/`).
2. hPanel → Websites → rianya.in → Deployments → Redeploy → Upload new files → choose the zip → Save and redeploy.
3. Entry file: `src/server.js`, Node 20, package manager npm.

## Settings and secrets

All passwords and keys live only in Hostinger → Environment variables, never in the code. The list of variables is in `.env.example`.

## Data and backups

The database (`rianya.db`) and uploaded photos are kept outside the app folder, in `DATA_DIR` (on Hostinger: `domains/rianya.in/rianya-data`), so they survive redeploys. Back up that folder regularly.
