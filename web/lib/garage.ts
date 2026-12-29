/**
 * The dream garage's families (cars, motorbikes, bicycles, aircraft...) and the filters each one is judged by.
 * Family ids match the backend's FAMILIES (backend/cinegraph/domains/wikidata_domains.py); items exported before
 * families existed are cars.
 */
import type { Entity } from "./types";

export type Family = "car" | "moto" | "bike" | "scooter" | "skate" | "surf" | "snow" | "air" | "boat" | "utility";

/** Every family in the order the app shows them. */
export const FAMILIES: { id: Family; label: string; icon: string }[] = [
  { id: "car", label: "Cars", icon: "🏎️" },
  { id: "moto", label: "Motorbikes", icon: "🏍️" },
  { id: "bike", label: "Bicycles", icon: "🚲" },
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

/** "model" (a Ducati Monster), "type" (a gravel bike) or "maker" (Canyon). */
export type Kind = "model" | "type" | "maker";
export const KINDS: [Kind, string][] = [["model", "Models"], ["type", "Kinds"], ["maker", "Makers"]];
export const kindOf = (e: Entity): Kind => {
  const k = e.item?.meta?.kind;
  return k === "type" || k === "maker" ? k : "model";
};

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

/** One family-specific filter: a spec and the ranges people think in. */
export type SpecFilter = { key: string; label: string; ranges: [string, number, number][] };

export const SPEC_FILTERS: Record<Family, SpecFilter[]> = {
  car: [], // cars keep their own engine / power / seats / drive chips
  moto: [
    { key: "hp", label: "Power", ranges: [["< 50 hp", 0, 50], ["50–100 hp", 50, 100], ["100–150 hp", 100, 150], ["150 hp +", 150, 1e9]] },
    { key: "kg", label: "Weight", ranges: [["< 150 kg", 0, 150], ["150–200 kg", 150, 200], ["200 kg +", 200, 1e9]] },
    { key: "vmax", label: "Top speed", ranges: [["< 150 km/h", 0, 150], ["150–250 km/h", 150, 250], ["250 km/h +", 250, 1e9]] },
  ],
  bike: [{ key: "kg", label: "Weight", ranges: [["< 10 kg", 0, 10], ["10–15 kg", 10, 15], ["15 kg +", 15, 1e9]] }],
  scooter: [
    { key: "hp", label: "Power", ranges: [["< 5 hp", 0, 5], ["5–15 hp", 5, 15], ["15 hp +", 15, 1e9]] },
    { key: "vmax", label: "Top speed", ranges: [["≤ 25 km/h", 0, 26], ["25–50 km/h", 26, 51], ["50 km/h +", 51, 1e9]] },
  ],
  skate: [],
  surf: [{ key: "length", label: "Overall length", ranges: [["< 2 m", 0, 2], ["2–3 m", 2, 3], ["3 m +", 3, 1e9]] }],
  snow: [],
  air: [
    { key: "seats", label: "Seats", ranges: [["1–4", 1, 5], ["5–20", 5, 21], ["21–150", 21, 151], ["150 +", 151, 1e9]] },
    { key: "vmax", label: "Top speed", ranges: [["< 300 km/h", 0, 300], ["300–900 km/h", 300, 900], ["900 km/h +", 900, 1e9]] },
    { key: "span", label: "Wingspan", ranges: [["< 15 m", 0, 15], ["15–40 m", 15, 40], ["40 m +", 40, 1e9]] },
    { key: "hp", label: "Power", ranges: [["< 300 hp", 0, 300], ["300 hp +", 300, 1e9]] },
  ],
  boat: [
    { key: "length", label: "Overall length", ranges: [["< 5 m", 0, 5], ["5–15 m", 5, 15], ["15–100 m", 15, 100], ["100 m +", 100, 1e9]] },
    { key: "kg", label: "Weight", ranges: [["< 1 t", 0, 1000], ["1–100 t", 1000, 1e5], ["100 t +", 1e5, 1e12]] },
  ],
  utility: [
    { key: "hp", label: "Power", ranges: [["< 150 hp", 0, 150], ["150–400 hp", 150, 400], ["400 hp +", 400, 1e9]] },
    { key: "kg", label: "Weight", ranges: [["< 3.5 t", 0, 3500], ["3.5–12 t", 3500, 12000], ["12 t +", 12000, 1e9]] },
  ],
};

/** True when e's spec falls in the named range of that filter (unknown specs never match). */
export function inRange(e: Entity, f: SpecFilter, range: string): boolean {
  const r = f.ranges.find(([n]) => n === range);
  const v = specOf(e, f.key);
  return !!r && v != null && v >= r[1] && v < r[2];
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
