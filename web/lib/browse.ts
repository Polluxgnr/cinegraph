/** The search page's list: every title that fits, in the order asked for, a page at a time. */
import type { DomainData } from "./data";
import { blocked, context, recommend, type Rec, scoreOne } from "./engine/recommend";
import { videoScore } from "./facets";
import { orderBy } from "./garage";
import { timeOf } from "./recipe";
import { euros } from "./format";
import { holds, relevance, searchText } from "./search";
import type { State } from "./store";
import { crowdRating, minutesOf } from "./text";
import type { Entity } from "./types";

export type Sort = "match" | "date" | "popular" | "rating" | "length" | "liked" | "price-up" | "price-down" | `best:${string}`; // best:hp = the garage's "Most powerful"

export interface BrowseOptions {
  accept: (e: Entity) => boolean;
  words: string[];
  sort: Sort;
  limit: number;
  includeAnswered?: boolean;
  /** what is on screen already: "show more" adds to it and moves nothing */
  shown?: Rec[];
  /** an order of its own (fridge mode); smaller comes first */
  order?: (a: Entity, b: Entity) => number;
}
export interface Found { recs: Rec[]; total: number }

const price = (e: Entity) => euros(e.item?.meta);
/** The value a sort goes by, highest first; undefined puts a title at the end. */
function sortValue(d: DomainData, sort: Exclude<Sort, "match">, today = new Date().toISOString().slice(0, 10)): (e: Entity) => number | undefined {
  switch (sort) {
    // what isn't out yet comes after everything that is
    case "date": return (e) => (e.date ? (e.date.slice(0, 10) <= today ? 1e14 : 0) + Date.parse(e.date) : undefined);
    case "popular": return (e) => e.pop;
    case "rating": return (e: Entity) => {
      const c = crowdRating(e.film);
      return c ? (c.v * c.n + 6.5 * 500) / (c.n + 500) : undefined; // 9.6 from sixty votes isn't the best film ever made
    };
    case "length": return (e) => -(minutesOf(e) || (e.domain === "recipes" ? timeOf(e) ?? 0 : 0)) || undefined;
    case "liked": return (e) => videoScore(e, d.entities) ?? undefined;
    case "price-up": return (e) => -price(e) || undefined;
    case "price-down": return (e) => price(e) || undefined;
    default: {
      const o = orderBy(sort.slice(5));
      return (e) => { const v = o?.value(e); return v == null ? undefined : o!.better === "high" ? v : -v; };
    }
  }
}

export function browse(d: DomainData, s: State, o: BrowseOptions): Found {
  const { words, limit, sort } = o;
  const seen = (e: Entity) => !!s.feedback[e.key] && !o.includeAnswered && !s.lists[e.key];
  const fits = (e: Entity) => {
    if (words.length) return holds(searchText(d, e), words) && o.accept(e); // a title you name is shown, answered or filtered out or not
    return !seen(e) && !blocked(e, s) && o.accept(e);
  };
  const rows: number[] = [];
  d.entities.forEach((e, row) => fits(e) && rows.push(row));
  const c = context(d, s);
  const score = (row: number) => scoreOne(d, s, row, c);
  const page = (sorted: number[]) => sorted.slice(0, limit).map(score);

  const { order } = o;
  if (order) return { total: rows.length, recs: page(rows.sort((a, b) => order(d.entities[a], d.entities[b]) || d.entities[b].pop - d.entities[a].pop)) };
  if (sort !== "match") {
    const value = sortValue(d, sort);
    const v = new Map(rows.map((row) => [row, value(d.entities[row]) ?? -Infinity]));
    return { total: rows.length, recs: page(rows.sort((a, b) => v.get(b)! - v.get(a)! || d.entities[b].pop - d.entities[a].pop)) };
  }
  if (words.length) {
    // where the words hit first, then how much you'd like it; among the many hits of a common word, the known ones are scored
    const rel = new Map(rows.map((row) => [row, relevance(searchText(d, d.entities[row]), words)]));
    const best = rows.sort((a, b) => rel.get(b)! - rel.get(a)! || d.entities[b].pop - d.entities[a].pop).slice(0, limit * 2).map(score);
    return { total: rows.length, recs: best.sort((a, b) => rel.get(b.scored.row)! + b.p - rel.get(a.scored.row)! - a.p).slice(0, limit) };
  }
  const ok = new Set(rows);
  const shown = o.shown ?? [];
  const before = new Set(shown.map((r) => r.entity.key));
  const recs = recommend(d, s, {
    n: limit, explore: shown.length ? 0 : 0.1, diversity: 0.9, includeAnswered: o.includeAnswered, includeListed: true,
    noCaps: shown.length > 0, filter: (e) => !before.has(e.key) && ok.has(d.index.get(e.key)!),
  });
  return { total: rows.length, recs: [...shown, ...recs].slice(0, limit) };
}
