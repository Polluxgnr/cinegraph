/**
 * The search box's index: every text a title can be found by, folded once ("Amélie" -> "amelie") and kept. Folding the
 * whole catalogue again on every letter took longer than ranking it.
 */
import { type DomainData, isFilmData } from "./data";
import { ingredientText } from "./facets";
import { garageNames, makerOf } from "./garage";
import { warmPeople } from "./people";
import { normTitle } from "./text";
import type { Entity } from "./types";

/** Strongest first: the title's names, who made it, who plays in it, then its tags. */
const folded = new WeakMap<Entity, string[]>();
export function searchText(d: DomainData, e: Entity): string[] {
  let texts = folded.get(e);
  if (texts) return texts;
  const f = e.film;
  if (f) {
    const people = "people" in d ? (d as { people: string[] }).people : [];
    const names = (ids: number[] = []) => ids.map((i) => people[i]).join(" ");
    texts = [`${e.title} ${f.t} ${f.tf ?? ""} ${f.ot ?? ""}`, names([...(f.dir ?? []), ...(f.cre ?? [])]), `${names(f.cast?.slice(0, 8))} ${e.subtitle}`, e.tags.join(" ")];
  } else if (e.domain === "cars") texts = [garageNames(e), makerOf(e) ?? "", e.subtitle, e.tags.join(" ")];
  else texts = [`${e.title} ${typeof e.item?.meta?.fr === "string" ? e.item.meta.fr : ""}`, "", e.subtitle, `${e.tags.join(" ")} ${e.domain === "recipes" ? ingredientText(e) : ""}`];
  texts = texts.map(normTitle);
  folded.set(e, texts);
  return texts;
}

export const holds = (texts: string[], words: string[]) => words.every((w) => texts.some((x) => x.includes(w)));

/** How well the words fit: a title beats a director, a director beats the cast, and a whole word beats part of one. */
export function relevance(texts: string[], words: string[]): number {
  let sum = 0;
  for (const w of words) {
    const at = texts.findIndex((x) => x.includes(w));
    if (at < 0) continue;
    sum += (4 - at) * (` ${texts[at]} `.includes(` ${w} `) ? 2 : 1);
  }
  return sum;
}

/** Folds the catalogue in small slices while nothing else happens, so the first letter typed is as quick as the next. */
export function warmSearch(d: DomainData): () => void {
  let at = 0;
  let timer: ReturnType<typeof setTimeout>;
  const slice = () => {
    const until = performance.now() + 8;
    while (at < d.entities.length && performance.now() < until) searchText(d, d.entities[at++]);
    let left = at < d.entities.length;
    if (!left && isFilmData(d)) do left = warmPeople(d); while (left && performance.now() < until);
    if (left) timer = setTimeout(slice, 16);
  };
  timer = setTimeout(slice, 200);
  return () => clearTimeout(timer);
}
