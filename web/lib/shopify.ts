/**
 * What a brand's shop sells right now, from Shopify's Global Catalog: the public door Shopify keeps for shopping apps
 * (https://shopify.dev/docs/agents/catalog). No key; every request names the profile this site publishes.
 *
 * Its rules shape this file: answers are for a person looking at a brand, never for a collection. So nothing is asked
 * before a brand page is open, ten pieces come at a time, prices are forgotten after ten minutes, nothing is written to
 * disk, and links go out exactly as they came in.
 */
import { currentLang } from "./i18n";

export const CATALOG = "https://catalog.shopify.com/api/ucp/mcp";
/** web/public/ucp/agent.json, through jsDelivr: a profile must come with "Cache-Control: public", which GitHub Pages doesn't send. */
export const PROFILE = "https://cdn.jsdelivr.net/gh/Polluxgnr/cinegraph@main/web/public/ucp/agent.json";
export const PAGE = 10; // the most an app without a key gets at once
const KEEP = 10 * 60_000;

export interface ShopPiece { id: string; title: string; url: string; image?: string; price?: number; before?: number; currency?: string }
export interface ShopPage { pieces: ShopPiece[]; next: string | null; known: boolean } // known: the shop is on Shopify

type Money = { amount?: unknown; currency?: unknown };
type Raw = {
  error?: unknown;
  result?: { isError?: boolean; structuredContent?: {
    products?: { id?: unknown; title?: unknown; media?: { type?: string; url?: unknown }[]; variants?: { url?: unknown; price?: Money; list_price?: Money }[] }[];
    messages?: { code?: string }[];
    pagination?: { has_next_page?: boolean; cursor?: unknown };
  } };
};

const web = (u: unknown): string | undefined => (typeof u === "string" && /^https:\/\//i.test(u) ? u : undefined);

/** The card's size instead of the original: a parameter Shopify's image host offers for this. */
function photo(u: unknown): string | undefined {
  const s = web(u);
  if (!s?.startsWith("https://cdn.shopify.com/")) return s;
  const x = new URL(s);
  x.searchParams.set("width", "600");
  return x.href;
}

/** 9990 EUR -> 99.9, 12000 JPY -> 12000: amounts come in the currency's smallest unit. */
function money(m?: Money): number | undefined {
  if (typeof m?.amount !== "number" || typeof m.currency !== "string" || !/^[A-Z]{3}$/.test(m.currency)) return undefined;
  return m.amount / 10 ** (new Intl.NumberFormat("en", { style: "currency", currency: m.currency }).resolvedOptions().maximumFractionDigits ?? 2);
}

export function readPage(raw: Raw): ShopPage {
  const c = raw.result?.structuredContent;
  if (raw.error || raw.result?.isError || !c) throw new Error("empty");
  // a shop it doesn't know is dropped from the request: with a word to search, the rest would be other people's shops
  if (c.messages?.some((m) => m.code === "shop_filter_unresolved")) return { pieces: [], next: null, known: false };
  const pieces = (c.products ?? []).flatMap((p): ShopPiece[] => {
    const v = p.variants?.[0], url = web(v?.url);
    if (!v || !url || typeof p.id !== "string" || typeof p.title !== "string") return [];
    const price = money(v.price), before = money(v.list_price);
    return [{ id: p.id, title: p.title, url, image: photo(p.media?.find((m) => m.type === "image")?.url), price,
              before: price && before && before > price ? before : undefined, currency: price ? String(v.price!.currency) : undefined }];
  });
  const cursor = c.pagination?.has_next_page ? c.pagination.cursor : null;
  return { pieces, next: typeof cursor === "string" ? cursor : null, known: true };
}

const seen = new Map<string, { at: number; page: ShopPage }>();

/** Ten pieces of a shop: a sample of it, or what answers to a word ("hoodie"). `cursor` is a page's `next`. */
export async function shopNow(host: string, word = "", cursor: string | null = null): Promise<ShopPage> {
  const lang = currentLang(), key = [host, word, cursor, lang].join("|"), old = seen.get(key);
  if (old && Date.now() - old.at < KEEP) return old.page;
  const r = await fetch(CATALOG, {
    // no Content-Type of ours: a JSON one makes the browser ask first (OPTIONS), and the catalogue answers that with an error
    method: "POST", signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_catalog", arguments: {
      meta: { "ucp-agent": { profile: PROFILE } },
      catalog: {
        ...(word ? { query: word } : {}), view: "compact",
        filters: { shops: [host], available: true }, context: { address_country: "FR", currency: "EUR", language: lang },
        pagination: { limit: PAGE, ...(cursor ? { cursor } : {}) },
      },
    } } }),
  });
  if (!r.ok) throw new Error(String(r.status));
  const page = readPage(await r.json());
  seen.set(key, { at: Date.now(), page });
  return page;
}

/** The same product, whatever tracking its link carries that day. */
export function sameProduct(a: string | undefined, b: string): boolean {
  try {
    const [x, y] = [new URL(a ?? ""), new URL(b)];
    return x.host === y.host && x.pathname === y.pathname;
  } catch {
    return false;
  }
}
