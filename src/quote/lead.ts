import type { Customer } from './quote.ts';

/**
 * A phone number as we keep it: +91 and ten digits for an Indian mobile, or the number as typed
 * when it starts with another country code. null when it is not a phone number we can call.
 */
export function cleanPhone(raw: string): string | null {
  const s = raw.replace(/[\s\-().]/g, '');
  if (/^\+(?!91)\d{8,15}$/.test(s)) return s;
  const m = /^(?:\+91|91|0)?([6-9]\d{9})$/.exec(s);
  return m ? `+91${m[1]}` : null;
}

export type LeadField = 'name' | 'company' | 'city' | 'phone' | 'email';
/** what is wrong with the details, per field, in words for the form; empty when they can be sent */
export function leadErrors(c: Customer): Partial<Record<LeadField, string>> {
  const e: Partial<Record<LeadField, string>> = {};
  if (c.name.trim().length < 2) e.name = 'Please enter your name.';
  if (c.company.trim().length < 2) e.company = 'Please enter your company.';
  if (c.city.trim().length < 2) e.city = 'Please enter your city.';
  if (!c.phone.trim()) e.phone = 'Please enter your phone number.';
  else if (!cleanPhone(c.phone)) e.phone = 'Enter a 10-digit mobile number, or start with + and your country code.';
  if (c.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email.trim())) e.email = 'This email address does not look right.';
  return e;
}

/** the details as they are sent and printed: trimmed, the phone number in one form */
export const cleanLead = (c: Customer): Customer => ({ name: c.name.trim(), company: c.company.trim(), city: c.city.trim(), phone: cleanPhone(c.phone) ?? c.phone.trim(), email: c.email.trim(), notes: c.notes.trim().slice(0, 600), offers: !!c.offers });
/** a phone number for print: +91 98765 43210 */
export const showPhone = (p: string) => (p.startsWith('+91') && p.length === 13 ? `+91 ${p.slice(3, 8)} ${p.slice(8)}` : p);

/** a company website as typed, tidied: no "https://", no trailing slash, at most 120 characters; '' when it is not a web address */
export function cleanWebsite(raw: string): string {
  const s = raw.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return s.length <= 120 && /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(s) ? s.toLowerCase() : '';
}
