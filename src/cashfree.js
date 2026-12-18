'use strict';
const crypto = require('crypto');

const API_VERSION = '2025-01-01';
const base = () => (process.env.CASHFREE_ENV === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg');
const isMock = () => String(process.env.PAYMENT_MOCK || 'false') === 'true';
const configured = () => isMock() || (!!process.env.CASHFREE_APP_ID && !!process.env.CASHFREE_SECRET_KEY);

async function call(method, path, body) {
  const res = await fetch(base() + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'x-api-version': API_VERSION,
      'x-client-id': process.env.CASHFREE_APP_ID,
      'x-client-secret': process.env.CASHFREE_SECRET_KEY
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error('Cashfree: ' + (data.message || res.status));
    e.status = 502; e.cf = data; throw e;
  }
  return data;
}

/* Create a Cashfree order and return its payment_session_id */
async function createOrder({ cfOrderId, amount, customer, orderRef }) {
  if (isMock()) return { payment_session_id: 'mock_' + cfOrderId, order_id: cfOrderId, mock: true };
  const front = (process.env.FRONTEND_URL || '').replace(/\/$/, '');
  const back = (process.env.BACKEND_URL || '').replace(/\/$/, '');
  const body = {
    order_id: cfOrderId,
    order_amount: Number(amount.toFixed(2)),
    order_currency: 'INR',
    customer_details: {
      customer_id: 'c_' + customer.phone,
      customer_name: customer.name,
      customer_phone: customer.phone,
      ...(customer.email ? { customer_email: customer.email } : {})
    },
    order_meta: {
      return_url: `${front}/?order_id=${encodeURIComponent(orderRef)}#order-status`,
      ...(back.startsWith('https://') ? { notify_url: `${back}/api/payments/webhook` } : {})
    },
    order_note: 'RIANYA order ' + orderRef
  };
  return call('POST', '/orders', body);
}

async function getOrder(cfOrderId) {
  if (isMock()) return { order_id: cfOrderId, order_status: 'PAID', mock: true };
  return call('GET', '/orders/' + encodeURIComponent(cfOrderId));
}

/* Webhook signature: base64( HMAC_SHA256( timestamp + rawBody, secretKey ) ) */
function verifyWebhook(rawBody, timestamp, signature) {
  if (!timestamp || !signature || !process.env.CASHFREE_SECRET_KEY) return false;
  const expected = crypto.createHmac('sha256', process.env.CASHFREE_SECRET_KEY).update(String(timestamp) + rawBody).digest('base64');
  const a = Buffer.from(expected), b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { createOrder, getOrder, verifyWebhook, isMock, configured, mode: () => (process.env.CASHFREE_ENV === 'production' ? 'production' : 'sandbox') };
