/** Numbers, prices and dates the way the interface language writes them. */
import { currentLang, dateLocale } from "./i18n";

const formats = new Map<string, Intl.NumberFormat>();
/** Formatters are slow to make and lists use thousands: one of each kind is kept. */
function numbers(o: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${dateLocale()}|${JSON.stringify(o)}`;
  let f = formats.get(key);
  if (!f) formats.set(key, (f = new Intl.NumberFormat(dateLocale(), o)));
  return f;
}

/** 24188 -> "24 188"; with one decimal, 7.4 -> "7,4". */
export const fmtNum = (n: number, digits = 0) => numbers({ minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
/** 1234567 -> "1,2 M", 45200 -> "45 k". */
export const compact = (n: number) => numbers({ notation: "compact", maximumFractionDigits: n >= 1e4 && n < 1e6 ? 0 : 1 }).format(n);
/** 0.87 -> "87 %". */
export const fmtPct = (share: number) => numbers({ style: "percent" }).format(share);

/** "700–1,000 hp" -> "700–1 000 ch", "< 3.5 t" -> "< 3,5 t". */
export const rangeName = (range: string) => (currentLang() === "fr" ? range.replace(/\bhp\b/, "ch").replace(/(\d),(?=\d{3})/g, "$1\u202f").replace(/(\d)\.(?=\d)/g, "$1,") : range);

/** A price, "≈ 250 k €" style for big numbers. */
export function fmtPrice(amount?: number | null, approx = false, currency = "EUR"): string {
  if (!amount) return "";
  let v: string;
  try {
    v = numbers({ style: "currency", currency, maximumFractionDigits: amount >= 1e6 ? 1 : 0, ...(amount >= 1e4 ? { notation: "compact" as const } : {}) }).format(amount);
  } catch {
    v = `${Math.round(amount)} ${currency}`; // a shop's own idea of a currency code
  }
  return approx ? `≈ ${v}` : v;
}

type Priced = { price?: unknown; currency?: unknown; price_approx?: unknown; shop_price?: unknown; shop_currency?: unknown };
const amount = (x: unknown) => (typeof x === "number" && x > 0 ? x : 0);

/** The price in euros to sort and filter by; 0 when there is none, or when it is only known in another currency. */
export const euros = (m?: Priced | null): number => (typeof m?.currency === "string" && m.currency !== "EUR" ? 0 : amount(m?.price));

/** What something costs, in the currency it was given in. */
export const priceOf = (m?: Priced | null): string => fmtPrice(amount(m?.price), m?.price_approx === true, typeof m?.currency === "string" ? m.currency : "EUR");

/** What the shop itself shows, when the euros are a conversion: "44 $US". */
export const shopPrice = (m?: Priced | null): string => (typeof m?.shop_currency === "string" ? fmtPrice(amount(m.shop_price), false, m.shop_currency) : "");

/** Days on the calendar from today to a date ("2026-12-30" is tomorrow all day long on the 29th, whatever the hour). */
export function daysUntil(date: string, now = Date.now()): number {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  const today = new Date(now);
  return Math.round((new Date(y, m - 1, d).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 864e5);
}

type When = string | number | Date;
export const fmtDate = (at: When, o: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) => new Date(at).toLocaleDateString(dateLocale(), o);
export const fmtTime = (at: When) => new Date(at).toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" });
