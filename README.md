# RIANYA Backend (Node.js)

Is folder mein RIANYA store ka backend hai:

- **Orders**: website se aane wale saare orders (COD + online)
- **Cashfree payment**: UPI, cards, net banking, wallets (aapka verified Cashfree account)
- **Stock**: order aate hi stock apne aap kam hota hai, cancel karne par wapas jud jaata hai
- **Prices aur discount codes**: admin se badlo, website par turant update
- **Contact messages + newsletter emails**
- **Order tracking**: customer order number + mobile number se status dekh sakta hai
- **Admin panel**: `/admin` par (login wala)

Data ek file mein save hota hai: `data/rianya.db`. **Is file ka backup rakhna zaroori hai.**

---

## 1. Ek baar ki setup (aapke computer par)

1. **Node.js install karo** (sirf ek baar): https://nodejs.org se **LTS** version download karke install karo.
2. Dono zip ko **ek hi folder** mein extract karo, taaki aisa dikhe:
   ```
   RIANYA/
     rianya-backend/
     rianya-frontend/
   ```
   Is tarah backend website ko bhi saath mein chala deta hai.
3. `rianya-backend` folder mein **`.env.example` ki copy banao aur uska naam `.env` rakho**. Usme ye bharo:
   - `ADMIN_EMAIL` aur `ADMIN_PASSWORD`: admin login ke liye (password strong rakho)
   - `SESSION_SECRET`: koi bhi lamba random text
   - Cashfree keys (neeche step 3 dekho)

## 2. Chalana

- **Windows:** `start.bat` par double-click karo.
- **Mac / Linux:** terminal mein `rianya-backend` folder kholo, phir chalao:
  ```
  npm install
  npm start
  ```

Phir browser mein kholo:

- Website: http://localhost:4000
- Admin: http://localhost:4000/admin

## 3. Cashfree jodna

1. Cashfree Merchant Dashboard → **Developers → API Keys**.
2. Pehle **Test (Sandbox)** keys lo. `.env` mein ye bharo:
   ```
   CASHFREE_ENV=sandbox
   CASHFREE_APP_ID=aapki_test_app_id
   CASHFREE_SECRET_KEY=aapki_test_secret_key
   PAYMENT_MOCK=false
   ```
3. Website par ek test order karo. Cashfree ka test payment page khulega.
4. Sab theek ho jaaye to **Production** keys lagao aur `CASHFREE_ENV=production` karo.
5. **Webhook** (live server par, https zaroori hai): Cashfree Dashboard → Developers → Webhooks mein ye URL daalo:
   `https://AAPKA-DOMAIN/api/payments/webhook`.
   Webhook ke bina bhi payment confirm hota hai, kyunki customer ke wapas aane par backend Cashfree se khud check karta hai. Webhook lagane se wo case bhi cover ho jaata hai jab customer payment ke baad browser band kar de.

> Bina Cashfree keys ke sirf **Cash on Delivery** chalega. Sirf testing ke liye `PAYMENT_MOCK=true` karoge to payment simulate hoga, asli paisa nahi katega. **Live site par ise kabhi `true` mat rakhna.**

## 4. Pehle kaam (admin mein)

1. **Products & stock** mein har product ka **asli stock** daalo (shuru mein demo ke liye 100 / 140 likha hai).
2. Prices check karo.
3. **Discount codes** check karo: RIANYALAUNCH25, GLOW15 (31 Dec tak), COMEBACK10, MISSYOU15. Jo nahi chahiye use band ya delete karo.
4. **Settings** mein admin password badlo.

## 5. Future mein VPS par (jab lenge)

- VPS par Node.js 20 ya usse naya version install karo. Dono folder upload karo, `.env` mein `FRONTEND_URL` aur `BACKEND_URL` ko `https://rianya.in` karo, phir `npm install` aur `npm start` chalao.
- Server hamesha chalta rahe, iske liye **pm2** use karo: `npm i -g pm2`, phir `pm2 start src/server.js --name rianya`, phir `pm2 save`.
- Nginx se domain jodo aur SSL (https) lagao. Cashfree production ke liye https zaroori hai.
- `data/rianya.db` ka roz backup lo.

## 6. Agar frontend alag jagah host karo

Agar website alag domain par hai (jaise Hostinger shared hosting) aur backend alag par:

- Frontend ki `assets/js/config.js` mein `API_BASE: 'https://api.rianya.in'` likho.
- Backend `.env` mein `ALLOWED_ORIGINS=https://rianya.in` likho.

## API (developer ke liye)

| Method | URL | Kaam |
|---|---|---|
| GET | /api/health | server check |
| GET | /api/products | price + available stock |
| GET | /api/coupons/:code | code check |
| POST | /api/quote | bag ka total (server calculate karta hai) |
| POST | /api/orders | order banao (COD ya Cashfree session) |
| GET | /api/orders/:id/status | payment verify + status |
| POST | /api/orders/:id/retry | payment dobara try |
| POST | /api/payments/webhook | Cashfree webhook (signature verified) |
| POST | /api/track | order number + mobile se tracking |
| POST | /api/contact, /api/subscribe | contact form, newsletter |
| /api/admin/* | | admin (login cookie zaroori) |

Admin password bhool gaye? `.env` mein naya `ADMIN_PASSWORD` likho aur `npm run reset-admin` chalao.
