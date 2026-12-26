/**
 * What is just out, dated or announced, and why it concerns you. From films/upcoming.json (export_wide.py), your follows,
 * your answers and your lists. A title without a reason stays out.
 */
import { expandFilm, type FilmData, filmEntity, json, manifest } from "./data";
import { blocked, scoreOne } from "./engine/recommend";
import { isDone, type State } from "./store";
import type { Entity, Film } from "./types";

type Soon = Film & { fr?: 1; p?: [number, string][]; saga?: number[] };
export interface Upcoming {
  titles: { id: number; d?: string; fr?: 1 }[]; // main catalogue
  seasons: { id: number; s: number; d: string }[];
  wide?: Soon[]; // `p`: [person index, jobs or "" for an actor]; `saga`: the main catalogue's films of the same saga
}

export type Reason =
  | { kind: "person"; name: string; as: "director" | "creator" | "writer" | "cast" }
  | { kind: "saga"; after: string }
  | { kind: "season"; n: number }
  | { kind: "listed" }
  | { kind: "taste"; p: number };
export interface FeedItem { e: Entity; date?: string; fr: boolean; reason: Reason }

const STRENGTH: Record<Reason["kind"], number> = { person: 5, saga: 4, season: 3, listed: 2, taste: 1 };
const TASTE_FROM = 0.72; // a match this strong is a reason of its own
const LIKED = new Set(["fav", "loved", "liked", "watching"]);
const TURNED_DOWN = new Set(["disliked", "dropped", "never"]);
export const RECENT_DAYS = 60;

export async function loadUpcoming(): Promise<Upcoming | null> {
  if (!(await manifest()).domains.films?.wide) return null; // data built before the feed
  return json<Upcoming>("/data/films/upcoming.json").catch(() => null);
}

const day = (t: number) => new Date(t).toISOString().slice(0, 10);

export function buildFeed(d: FilmData, s: State, up: Upcoming, now = Date.now()): FeedItem[] {
  const following = s.settings.following ?? {};
  const first = day(now - RECENT_DAYS * 864e5);
  const actionOf = (id: number) => s.feedback[`films:${id}`]?.action;

  const person = (people: [number, string][]): Reason | null | "avoid" => {
    let best: Reason | null = null;
    for (const [i, jobs] of people) {
      const name = d.people[i];
      if (following[name] === -1) return "avoid";
      if (following[name] !== 1 || (best && !jobs)) continue;
      const as = jobs.includes("Director") ? "director" : jobs.includes("Creator") ? "creator" : jobs ? "writer" : "cast";
      if (!best || (best.kind === "person" && best.as === "cast") || as === "director") best = { kind: "person", name, as };
    }
    return best;
  };
  /** The last film of the saga you saw, unless it put you off. */
  const saga = (ids: number[], self: number): Reason | null => {
    const seen = ids.filter((id) => id !== self && isDone(actionOf(id)));
    const last = seen[seen.length - 1];
    if (last == null || TURNED_DOWN.has(actionOf(last)!)) return null;
    const row = d.index.get(`films:${last}`);
    return row == null ? null : { kind: "saga", after: d.entities[row].title };
  };
  // a good score alone doesn't bring in a language you have never watched
  const spoken = new Set<string | undefined>(["en", "fr"]);
  for (const fb of Object.values(s.feedback)) {
    const row = LIKED.has(fb.action) ? d.index.get(fb.key) : undefined;
    if (row != null) spoken.add(d.films[row]?.lang);
  }
  const out: FeedItem[] = [];
  const keep = (e: Entity, date: string | undefined, fr: boolean, reason: Reason | null | "avoid") => {
    const a = s.feedback[e.key]?.action;
    if (!reason || reason === "avoid" || isDone(a) || a === "never" || blocked(e, s) || (date && date < first)) return;
    out.push({ e, date, fr, reason });
  };

  for (const t of up.titles) {
    const row = d.index.get(`films:${t.id}`);
    if (row == null) continue;
    const f = d.films[row];
    const people: [number, string][] = [...(f.dir ?? []).map((i): [number, string] => [i, "Director"]), ...(f.cre ?? []).map((i): [number, string] => [i, "Creator"]),
      ...(f.wri ?? []).map((i): [number, string] => [i, "Writer"]), ...(f.cast ?? []).map((i): [number, string] => [i, ""])];
    let why = person(people) ?? saga((f.coll && d.collectionOf.get(f.coll)?.items) || [], f.id);
    if (!why && s.lists[`films:${f.id}`]) why = { kind: "listed" };
    if (!why && spoken.has(f.lang)) {
      const { p } = scoreOne(d, s, row);
      if (p >= TASTE_FROM) why = { kind: "taste", p };
    }
    keep(d.entities[row], t.d, !!t.fr, why);
  }
  for (const w of up.wide ?? []) {
    const row = d.index.get(`films:${w.id}`);
    const why = person(w.p ?? []) ?? saga(w.saga ?? [], w.id) ?? (s.lists[`films:${w.id}`] ? { kind: "listed" as const } : null);
    if (why && why !== "avoid") keep(row != null ? d.entities[row] : filmEntity(expandFilm({ ...w })), w.d, !!w.fr, why);
  }
  for (const x of up.seasons) {
    const row = d.index.get(`films:${x.id}`);
    const a = actionOf(x.id);
    if (row == null || !(LIKED.has(a ?? "") || s.progress[`films:${x.id}`]) || x.d < first || TURNED_DOWN.has(a ?? "")) continue;
    out.push({ e: d.entities[row], date: x.d, fr: false, reason: { kind: "season", n: x.s } });
  }
  return out;
}

/** What is close comes first: out within three months, then just out, then further away, then without a date. The
 * strongest reasons are kept when there are too many, and lead among what is just out. */
export function arrange(items: FeedItem[], now = Date.now(), limit = 36): FeedItem[] {
  const today = day(now);
  const near = day(now + 90 * 864e5);
  const strength = (x: FeedItem) => STRENGTH[x.reason.kind];
  const top = [...items].sort((a, b) => strength(b) - strength(a) || (a.date ?? "9").localeCompare(b.date ?? "9")).slice(0, limit);
  const dated = top.filter((x) => x.date).sort((a, b) => a.date!.localeCompare(b.date!));
  const own = (x: FeedItem) => Number(x.reason.kind !== "taste");
  return [
    ...dated.filter((x) => x.date! > today && x.date! <= near),
    ...dated.filter((x) => x.date! <= today).reverse().sort((a, b) => own(b) - own(a)),
    ...dated.filter((x) => x.date! > near),
    ...top.filter((x) => !x.date),
  ];
}
