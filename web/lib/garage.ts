/**
 * The dream garage's families (cars, motorbikes, bicycles, aircraft...) and the filters each one is judged by.
 * Family ids match the backend's FAMILIES (backend/cinegraph/domains/wikidata_domains.py); items exported before
 * families existed are cars.
 */
import { driveOf, engineOf, ENGINES, POWER } from "./facets";
import { dateLocale, t } from "./i18n";
import type { Entity } from "./types";

export type Family = "car" | "moto" | "bike" | "escooter" | "scooter" | "skate" | "surf" | "snow" | "air" | "boat" | "utility";

/** Every family in the order the app shows them. */
export const FAMILIES: { id: Family; label: string; icon: string }[] = [
  { id: "car", label: "Cars", icon: "🏎️" },
  { id: "moto", label: "Motorbikes", icon: "🏍️" },
  { id: "bike", label: "Bicycles", icon: "🚲" },
  { id: "escooter", label: "E-scooters", icon: "🛴" },
  { id: "scooter", label: "Scooters", icon: "🛵" },
  { id: "skate", label: "Skate & roller", icon: "🛹" },
  { id: "surf", label: "Surf", icon: "🏄" },
  { id: "snow", label: "Snowboards & skis", icon: "🏂" },
  { id: "air", label: "Aircraft", icon: "✈️" },
  { id: "boat", label: "Boats", icon: "⛵" },
  { id: "utility", label: "Trucks, tractors & vans", icon: "🚜" },
];

const IDS = new Set<string>(FAMILIES.map((f) => f.id));
export const isFamily = (x: string | null | undefined): x is Family => !!x && IDS.has(x);
export const familyOf = (e: Entity): Family => {
  const f = e.item?.meta?.family;
  return typeof f === "string" && isFamily(f) ? f : "car";
};
export const familyInfo = (f: Family) => FAMILIES.find((x) => x.id === f)!;

/** "model" (a Ducati Monster), "type" (a gravel bike), "maker" (Canyon) or "ship" (a class of warships or liners). */
export type Kind = "model" | "type" | "maker" | "ship";
export const KINDS: [Kind, string][] = [["model", "Models"], ["type", "Kinds"], ["maker", "Makers"], ["ship", "Ships"]];
export const kindOf = (e: Entity): Kind => {
  const k = e.item?.meta?.kind;
  return k === "type" || k === "maker" || k === "ship" ? k : "model";
};

/** How many of each kind a family (or the whole garage) holds. */
export function kindCounts(entities: Entity[], family: Family | null): Map<Kind, number> {
  const out = new Map<Kind, number>();
  for (const e of entities) if (!family || familyOf(e) === family) out.set(kindOf(e), (out.get(kindOf(e)) ?? 0) + 1);
  return new Map(KINDS.filter(([k]) => out.has(k)).map(([k]) => [k, out.get(k)!]));
}
/** What a family opens on: its models, unless it has next to none (surfboards are known by kind). */
export const mainKind = (counts: Map<Kind, number>): Kind | null => ((counts.get("model") ?? 0) >= 4 ? "model" : null);

export const specOf = (e: Entity, k: string): number | undefined => {
  const v = e.item?.meta?.[k];
  return typeof v === "number" && v > 0 ? v : undefined;
};

/** The maker a model is filed under (a maker's own card is its own maker). */
export function makerOf(e: Entity): string | undefined {
  if (kindOf(e) === "maker") return e.title;
  const m = e.item?.meta?.maker;
  if (typeof m !== "string" || !m) return undefined;
  const all = m.split(", ");
  return all.find((x) => e.title.startsWith(`${x} `)) ?? all[0]; // "Fiat, Maserati": the owner comes along with the maker
}

export function decadeOf(e: Entity): number | undefined {
  const y = Number((e.date ?? "").slice(0, 4));
  return y > 1800 ? Math.floor(y / 10) * 10 : undefined;
}

/** Names a model is searched by: title, French name, nicknames (Wikidata aliases), maker. */
export function garageNames(e: Entity): string {
  const m = e.item?.meta ?? {};
  const aliases = Array.isArray(m.aliases) ? m.aliases.filter((x): x is string => typeof x === "string") : [];
  return [e.title, typeof m.fr === "string" ? m.fr : "", ...aliases].join(" ");
}

/** One filter of a family: what it is called, its choices, and which vehicles a choice keeps. */
export type SpecFilter = { key: string; label: string; options: string[]; keeps: (e: Entity, option: string) => boolean };
type Range = [string, number, number];

/** A filter on a figure. A model sold from 90 to 320 hp belongs to every range it crosses; an unknown figure to none. */
const ranged = (key: string, label: string, ranges: Range[]): SpecFilter => ({
  key, label, options: ranges.map(([n]) => n),
  keeps: (e, option) => {
    const r = ranges.find(([n]) => n === option);
    const v = specOf(e, key);
    return !!r && v != null && (specOf(e, `${key}_max`) ?? v) >= r[1] && (specOf(e, `${key}_min`) ?? v) < r[2];
  },
});
const price = (...ranges: Range[]) => ranged("price", "Price", ranges);

const BIKES: [string, RegExp][] = [
  ["Road", /\b(road|racing|triathlon|time trial)\b/i], ["Gravel & cyclo-cross", /\b(gravel|cyclo-cross)\b/i], ["Mountain", /\bmountain\b/i],
  ["City & touring", /\b(city|touring|utility)\b/i], ["Cargo & folding", /\b(cargo|folding|freight)\b/i], ["Electric", /\b(electric|pedelec)\b/i], ["BMX & dirt", /\b(bmx|dirt)\b/i],
];
const bikeText = (e: Entity) => [e.item?.meta?.type ?? "", ...(e.item?.meta?.type ? [] : [e.title, ...e.tags])].join(" ");

export const SPEC_FILTERS: Record<Family, SpecFilter[]> = {
  car: [
    price(["< €15,000", 0, 15000], ["€15,000–40,000", 15000, 40000], ["€40,000–100,000", 40000, 1e5], ["€100,000–300,000", 1e5, 3e5], ["€300,000 +", 3e5, 1e12]),
    ranged("hp", "Power", POWER),
    { key: "engine", label: "Engine", options: ENGINES.map(([n]) => n), keeps: (e, o) => engineOf(e).includes(o) },
    { key: "drive", label: "Drive", options: ["RWD", "AWD", "4WD", "FWD"], keeps: (e, o) => (driveOf(e) ?? "").includes(o) },
    ranged("seats", "Seats", [["2 +", 2, 1e9], ["4 +", 4, 1e9], ["5 +", 5, 1e9]]),
  ],
  moto: [
    ranged("hp", "Power", [["< 50 hp", 0, 50], ["50–100 hp", 50, 100], ["100–150 hp", 100, 150], ["150 hp +", 150, 1e9]]),
    ranged("kg", "Weight", [["< 150 kg", 0, 150], ["150–200 kg", 150, 200], ["200 kg +", 200, 1e9]]),
    ranged("vmax", "Top speed", [["< 150 km/h", 0, 150], ["150–250 km/h", 150, 250], ["250 km/h +", 250, 1e9]]),
  ],
  bike: [
    { key: "type", label: "Type", options: BIKES.map(([n]) => n), keeps: (e, o) => !!BIKES.find(([n]) => n === o)?.[1].test(bikeText(e)) },
    price(["< €1,000", 0, 1000], ["€1,000–2,500", 1000, 2500], ["€2,500–5,000", 2500, 5000], ["€5,000 +", 5000, 1e9]),
    ranged("kg", "Weight", [["< 10 kg", 0, 10], ["10–15 kg", 10, 15], ["15 kg +", 15, 1e9]]),
  ],
  escooter: [
    price(["< €400", 0, 400], ["€400–600", 400, 600], ["€600 +", 600, 1e9]),
    ranged("range", "Range", [["< 40 km", 0, 40], ["40–60 km", 40, 60], ["60 km +", 60, 1e9]]),
    ranged("kg", "Weight", [["< 18 kg", 0, 18], ["18–25 kg", 18, 25], ["25 kg +", 25, 1e9]]),
    ranged("vmax", "Top speed", [["≤ 25 km/h", 0, 26], ["26 km/h +", 26, 1e9]]),
  ],
  scooter: [
    ranged("hp", "Power", [["< 5 hp", 0, 5], ["5–15 hp", 5, 15], ["15 hp +", 15, 1e9]]),
    ranged("vmax", "Top speed", [["≤ 25 km/h", 0, 26], ["25–50 km/h", 26, 51], ["50 km/h +", 51, 1e9]]),
  ],
  skate: [],
  surf: [ranged("length", "Overall length", [["< 2 m", 0, 2], ["2–3 m", 2, 3], ["3 m +", 3, 1e9]])],
  snow: [],
  air: [
    ranged("seats", "Seats", [["1–4", 1, 5], ["5–20", 5, 21], ["21–150", 21, 151], ["150 +", 151, 1e9]]),
    ranged("vmax", "Top speed", [["< 300 km/h", 0, 300], ["300–900 km/h", 300, 900], ["900 km/h +", 900, 1e9]]),
    ranged("span", "Wingspan", [["< 15 m", 0, 15], ["15–40 m", 15, 40], ["40 m +", 40, 1e9]]),
    ranged("hp", "Power", [["< 300 hp", 0, 300], ["300 hp +", 300, 1e9]]),
  ],
  boat: [
    ranged("length", "Overall length", [["< 5 m", 0, 5], ["5–15 m", 5, 15], ["15–100 m", 15, 100], ["100 m +", 100, 1e9]]),
    ranged("kg", "Weight", [["< 1 t", 0, 1000], ["1–100 t", 1000, 1e5], ["100 t +", 1e5, 1e12]]),
  ],
  utility: [
    ranged("hp", "Power", [["< 150 hp", 0, 150], ["150–400 hp", 150, 400], ["400 hp +", 400, 1e9]]),
    ranged("kg", "Weight", [["< 3.5 t", 0, 3500], ["3.5–12 t", 3500, 12000], ["12 t +", 12000, 1e9]]),
  ],
};

/** The best of a family by one figure: a row on its page, and a way to sort it. */
export interface Order { id: string; label: string; better: "high" | "low"; value: (e: Entity) => number | undefined; show: (v: number) => string }
const order = (key: string, label: string, better: Order["better"], show: Order["show"]): Order => ({ id: key, label, better, value: (e) => specOf(e, key), show });
const figure = (v: number) => v.toLocaleString(dateLocale(), { maximumFractionDigits: 1 });
const hp = (v: number) => t("{n} hp", { n: figure(v) });
const unit = (u: string) => (v: number) => `${figure(v)} ${u}`;
const POWERFUL = order("hp", "Most powerful", "high", hp);
const FASTEST = order("vmax", "Fastest", "high", unit("km/h"));
const LIGHTEST = order("kg", "Lightest", "low", unit("kg"));

export const ORDERS: Record<Family, Order[]> = {
  car: [POWERFUL, FASTEST, LIGHTEST],
  moto: [POWERFUL, FASTEST, LIGHTEST],
  bike: [LIGHTEST],
  escooter: [
    order("range", "Longest range", "high", unit("km")),
    LIGHTEST,
    { id: "range-price", label: "Most range for the price", better: "high", value: (e) => { const [km, eur] = [specOf(e, "range"), specOf(e, "price")]; return km && eur ? (km / eur) * 100 : undefined; }, show: (v) => t("{n} km per €100", { n: figure(v) }) },
    order("peak", "Most powerful motor", "high", unit("W")),
  ],
  scooter: [POWERFUL, FASTEST],
  skate: [],
  surf: [],
  snow: [],
  air: [FASTEST, order("seats", "Most seats", "high", (v) => t("{n} seats", { n: figure(v) })), order("span", "Widest wingspan", "high", unit("m"))],
  boat: [order("length", "Longest", "high", unit("m"))],
  utility: [POWERFUL],
};
const ORDER = new Map(Object.values(ORDERS).flat().map((o) => [o.id, o]));
export const orderBy = (id: string): Order | undefined => ORDER.get(id);

/** The first n of an order, best first (those whose figure is unknown stay out). */
export function topOf(entities: Entity[], o: Order, n: number): { e: Entity; v: number }[] {
  const sign = o.better === "high" ? -1 : 1;
  return entities.flatMap((e) => { const v = o.value(e); return v == null ? [] : [{ e, v }]; })
    .sort((a, b) => sign * (a.v - b.v) || b.e.pop - a.e.pop).slice(0, n);
}

/** Items per family, for the chips (families with nothing are left out). */
export function familyCounts(entities: Entity[]): Map<Family, number> {
  const out = new Map<Family, number>();
  for (const e of entities) out.set(familyOf(e), (out.get(familyOf(e)) ?? 0) + 1);
  return new Map(FAMILIES.filter((f) => out.get(f.id)).map((f) => [f.id, out.get(f.id)!]));
}

/** The makers of a family, most models first. */
export function makersIn(entities: Entity[], family: Family | null, n = 80): string[] {
  const c = new Map<string, number>();
  for (const e of entities) {
    if (family && familyOf(e) !== family) continue;
    const m = makerOf(e);
    if (m) c.set(m, (c.get(m) ?? 0) + 1);
  }
  return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([m]) => m).sort((a, b) => a.localeCompare(b));
}

/** Decades present in a family, newest first. */
export function decadesIn(entities: Entity[], family: Family | null): number[] {
  const s = new Set<number>();
  for (const e of entities) if (!family || familyOf(e) === family) { const d = decadeOf(e); if (d) s.add(d); }
  return [...s].sort((a, b) => b - a);
}
