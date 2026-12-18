'use strict';
/* Couriers and where customers can track a parcel.
   "page" is the courier's own public tracking page. When the admin pastes an exact
   tracking link for a parcel (for example from the Shiprocket panel), that link is used instead. */
const LIST = [
  { id: 'Delhivery', page: 'https://www.delhivery.com/tracking' },
  { id: 'Shiprocket', page: 'https://www.shiprocket.in/shipment-tracking/' },
  { id: 'Blue Dart', page: 'https://bluedart.com/tracking' },
  { id: 'DTDC', page: 'https://www.dtdc.com/' },
  { id: 'Xpressbees', page: 'https://www.xpressbees.com/' },
  { id: 'Ekart', page: 'https://ekartlogistics.com/' },
  { id: 'India Post', page: 'https://www.indiapost.gov.in/' },
  { id: 'Ecom Express', page: 'https://www.ecomexpress.in/' },
  { id: 'Shadowfax', page: 'https://www.shadowfax.in/' }
];
const URL_RE = /^https:\/\/[^\s"'<>]{4,400}$/;
function find(name) { const n = String(name || '').trim().toLowerCase(); return LIST.find(c => c.id.toLowerCase() === n) || null; }
/* everything a customer needs to follow the parcel */
function tracking(o) {
  if (!o) return null;
  const c = find(o.courier), link = URL_RE.test(o.tracking_url || '') ? o.tracking_url : (c ? c.page : '');
  if (!o.awb && !link) return null;
  return { courier: (c ? c.id : o.courier) || 'Courier', awb: o.awb || '', url: link, exact: !!(o.tracking_url && URL_RE.test(o.tracking_url)) };
}
module.exports = { LIST, URL_RE, find, tracking };
