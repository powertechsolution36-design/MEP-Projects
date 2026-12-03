/*
 * WhatsApp click-to-chat links, copied from the website's utils/whatsapp.js.
 *
 * wa.me needs the full international number with no "+", spaces or leading
 * zero. Numbers in this app are stored the way people type them, and a bare
 * 10-digit number makes wa.me open nothing at all.
 */

export const DEFAULT_COUNTRY_CODE = '91';

export function waNumber(phone, countryCode = DEFAULT_COUNTRY_CODE) {
  let d = String(phone || '').replace(/\D/g, '');
  if (!d) return '';
  d = d.replace(/^0+/, '');
  if (d.length === 10) d = countryCode + d;
  return d.length >= 11 && d.length <= 15 ? d : '';
}

export function whatsappUrl(phone, text) {
  const n = waNumber(phone);
  if (!n) return null;
  return `https://wa.me/${n}?text=${encodeURIComponent(text || '')}`;
}

/** "7447333377" -> "+91 74473 33377", for showing which number to send from. */
export function displayNumber(phone) {
  const n = waNumber(phone);
  if (!n) return String(phone || '');
  if (n.startsWith('91') && n.length === 12) return `+91 ${n.slice(2, 7)} ${n.slice(7)}`;
  return `+${n}`;
}
