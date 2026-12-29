import { effortOf, formatMinutes, timeOf } from "./recipe";
import type { Entity } from "./types";
import { compact, fmtPrice, priceOf, shopPrice } from "./format";
import { currentLang, dateLocale, t, tagName } from "./i18n";
/** Same normalisation as backend/cinegraph/textnorm.py, so matching behaves identically. */
const ARTICLES = ["the ", "a ", "an ", "le ", "la ", "les ", "l ", "un ", "une ", "el ", "il ", "lo ", "der ", "die ", "das "];
const ROMAN: [string, string][] = [[" ii", " 2"], [" iii", " 3"], [" iv", " 4"], [" v", " 5"]];

export function normTitle(s?: string | null): string {
  if (!s) return "";
  // plain ASCII, most titles, skips the slow Unicode steps
  let t = /^[\x20-\x7e]*$/.test(s)
    ? s.toLowerCase().replaceAll("&", " and ").replace(/[^a-z0-9]+/g, " ").trim()
    : s
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/['’]/g, " ")
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  for (const a of ARTICLES) {
    if (t.startsWith(a) && t.length > a.length + 2) {
      t = t.slice(a.length);
      break;
    }
  }
  for (const [k, v] of ROMAN) if (t.endsWith(k)) t = t.slice(0, -k.length) + v;
  return t;
}

export function fmtRuntime(min?: number | null): string {
  if (!min) return "";
  const h = Math.floor(min / 60);
  return h ? `${h}h${String(min % 60).padStart(2, "0")}` : `${min} min`;
}

/** Every name a film goes by, normalised: shown, English, French, original. */
export const titlesOf = (e: Entity): string[] => [...new Set([e.title, e.film?.t, e.film?.tf, e.film?.ot].map(normTitle).filter(Boolean))];

const num = (x: unknown) => (typeof x === "number" && x > 0 ? x : 0);

/** Length of anything watchable, in minutes (films, series episodes, videos). */
export function minutesOf(e: { film?: { rt?: number }; item?: { meta?: Record<string, unknown> } }): number {
  return e.film?.rt ?? num(e.item?.meta?.minutes);
}

/** The few numbers people judge a thing by: length, views, likes, comments for videos; price for cars and clothes. */
export function itemFacts(e: { domain: string; item?: { meta?: Record<string, unknown> } }): string[] {
  const m = e.item?.meta ?? {};
  const out: string[] = [];
  if (num(m.minutes)) out.push(fmtRuntime(num(m.minutes)));
  if (num(m.views)) out.push(t("{n} views", { n: compact(num(m.views)) }));
  if (num(m.likes)) out.push(`${compact(num(m.likes))} 👍`);
  if (num(m.comments)) out.push(`${compact(num(m.comments))} 💬`);
  if (typeof m.engine === "string") out.push(m.engine.replace(/ (petrol|diesel)$/i, ""));
  if (num(m.hp)) out.push(t("{n} hp", { n: num(m.hp) }));
  if (m.family === "bike" && typeof m.type === "string") out.push(tagName(m.type));
  if (num(m.range)) out.push(`${num(m.range)} km`);
  if (num(m.kg) && (m.family === "bike" || m.family === "escooter")) out.push(`${num(m.kg).toLocaleString(dateLocale())} kg`);
  if (e.domain === "recipes" && Array.isArray(m.ingredients)) {
    const r = e as unknown as Entity;
    const minutes = timeOf(r);
    if (minutes) out.push(`⏱ ${formatMinutes(minutes)}`);
    out.push(t(effortOf(r)));
  }
  // places: what a mid-range holiday day costs there (World Bank price levels, see lib/travel.ts)
  if (e.domain === "places" && Array.isArray(m.day) && typeof m.day[1] === "number") out.push(t("≈ {n} € a day", { n: m.day[1] }));
  if (num(m.price)) {
    const own = shopPrice(m);
    const p = priceOf(m) + (own ? ` (${own})` : "");
    out.push(m.kind === "brand" ? t("pieces around {price}", { price: p }) : m.price_kind === "from" ? t("from {price}", { price: p }) : m.price_kind === "market" ? t("{price} (market)", { price: p }) : m.price_kind === "new" ? t("{price} new", { price: p }) : num(m.before) > num(m.price) ? t("{price} instead of {before}", { price: p, before: fmtPrice(num(m.before), false, typeof m.currency === "string" ? m.currency : "EUR") }) : p);
  }
  if (m.sold_out === true) out.push(t("Sold out"));
  return out;
}

/** Useful places to go next for anything, by space (searches only: no tracking, no affiliate). */
export function exploreLinks(e: { domain: string; title: string; subtitle: string; film?: { y?: number; k?: string }; item?: { meta?: Record<string, unknown> } }): Record<string, string> {
  const q = (s: string) => encodeURIComponent(s);
  const name = e.title;
  const fr = currentLang() === "fr";
  const wiki = `https://${fr ? "fr" : "en"}.wikipedia.org/wiki/Special:Search?search=`;
  switch (e.domain) {
    case "films":
      return {
        "Reviews (SensCritique)": `https://www.senscritique.com/search?query=${q(name)}`,
        "Where to watch (JustWatch)": `https://www.justwatch.com/fr/recherche?q=${q(name)}`,
        "Behind the scenes": `https://www.youtube.com/results?search_query=${q(`${name} ${e.film?.y ?? ""} ${fr ? "coulisses" : "behind the scenes"}`)}`,
        "Soundtrack": `https://open.spotify.com/search/${q(`${name} soundtrack`)}`,
      };
    case "music":
      return {
        Spotify: `https://open.spotify.com/search/${q(name)}`,
        "YouTube (live)": `https://www.youtube.com/results?search_query=${q(`${name} live`)}`,
        "Concerts near me": `https://www.songkick.com/search?query=${q(name)}`,
        Wikipedia: `${wiki}${q(`${name} ${fr ? "musique" : "musician"}`)}`,
        Genius: `https://genius.com/search?q=${q(name)}`,
      };
    case "places":
      return {
        "Flights from Paris": `https://www.google.com/travel/flights?q=${q(fr ? `vols de Paris à ${name}` : `flights from Paris to ${name}`)}`,
        Stays: `https://www.airbnb.fr/s/${q(name)}/homes`,
        "Best time to go": `https://www.google.com/search?q=${q(fr ? `quand partir ${name}` : `best time to visit ${name}`)}`,
        "Videos": `https://www.youtube.com/results?search_query=${q(`${name} ${fr ? "guide de voyage 4k" : "travel guide 4k"}`)}`,
      };
    case "cars": {
      const fam = e.item?.meta?.family;
      if (fam && fam !== "car") {
        // motorbikes, bicycles, boards, aircraft, boats...: reviews, second-hand listings, the encyclopedia
        return {
          "Video reviews": `https://www.youtube.com/results?search_query=${q(`${name} ${fr ? "essai" : "review"}`)}`,
          "Second-hand (leboncoin)": `https://www.leboncoin.fr/recherche?text=${q(name)}`,
          Wikipedia: `${wiki}${q(name)}`,
          ...(fam === "moto" ? { Sound: `https://www.youtube.com/results?search_query=${q(`${name} ${fr ? "bruit moteur" : "exhaust sound"}`)}` } : {}),
        };
      }
      return {
        "Video reviews": `https://www.youtube.com/results?search_query=${q(`${name} ${fr ? "essai" : "review"}`)}`,
        "For sale (La Centrale)": `https://www.lacentrale.fr/listing?makesModelsCommercialNames=&searchText=${q(name)}`,
        "For sale (AutoScout24)": `https://www.autoscout24.fr/lst?search=${q(name)}`,
        "Sound": `https://www.youtube.com/results?search_query=${q(`${name} ${fr ? "bruit moteur" : "exhaust sound"}`)}`,
      };
    }
    case "brands":
      return {
        Instagram: `https://www.instagram.com/explore/search/keyword/?q=${q(name)}`,
        "Lookbook": `https://www.google.com/search?tbm=isch&q=${q(`${name} lookbook`)}`,
        Grailed: `https://www.grailed.com/shop?query=${q(name)}`,
        "Fit pics": `https://www.pinterest.com/search/pins/?q=${q(`${name} outfit`)}`,
      };
    case "recipes":
      return {
        Marmiton: `https://www.marmiton.org/recettes/recherche.aspx?aqt=${q(name)}`,
        "Video": `https://www.youtube.com/results?search_query=${q(`${name} ${fr ? "recette" : "recipe"}`)}`,
      };
    case "youtube":
      return { [t("More from {name}", { name: e.subtitle })]: `https://www.youtube.com/results?search_query=${q(e.subtitle)}` };
    default:
      return {};
  }
}

/** The crowd's rating out of 10: IMDb (official dataset, by far the most votes) when it has enough votes, else TMDB. */
export function crowdRating(f?: { ir?: number; ic?: number; va?: number; vc?: number }): { v: number; n: number; src: "IMDb" | "TMDB" } | null {
  if (!f) return null;
  if (f.ir && (f.ic ?? 0) >= 50) return { v: f.ir, n: f.ic!, src: "IMDb" };
  if (f.va && (f.vc ?? 0) >= 20) return { v: f.va, n: f.vc!, src: "TMDB" };
  return null;
}
