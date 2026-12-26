import { describe, expect, it } from "vitest";
import { browse, type BrowseOptions } from "./browse";
import { type DomainData, filmEntity } from "./data";
import { describes } from "./engine/query";
import { emptyState } from "./store";
import type { Film } from "./types";

const film = (id: number, t: string, more: Partial<Film> = {}): Film => ({ id, k: "movie", t, g: ["Drama"], y: 2000, d: `2000-01-${String((id % 28) + 1).padStart(2, "0")}`, va: 7, vc: 1000, pop: 5, ...more }) as Film;
function world(films: Film[]): DomainData {
  const entities = films.map((f) => filmEntity(f));
  return { name: "films", label: "Films", entities, index: new Map(entities.map((e, i) => [e.key, i])), emb: null, norms: new Float32Array(0), films, people: ["Agnès Varda", "Ann Lee"],
    collections: [], collectionOf: new Map(), cf: null, cfIndex: new Map(), cfReal: 0, subgenres: [] } as unknown as DomainData;
}
const look = (d: DomainData, o: Partial<BrowseOptions> = {}, s = emptyState()) => browse(d, s, { accept: () => true, words: [], sort: "match", limit: 60, ...o });
const titles = (f: { recs: { entity: { title: string } }[] }) => f.recs.map((r) => r.entity.title);

describe("search page", () => {
  const many = world(Array.from({ length: 300 }, (_, i) => film(i + 1, `Film ${i}`, { vc: 100 + i, dir: [], y: 1900 + (i % 100), d: `${1900 + (i % 100)}-05-01` })));

  it("sorts the whole catalogue, not the sixty best matches", () => {
    const f = look(many, { sort: "date", limit: 3 });
    expect(f.total).toBe(300);
    expect(f.recs.every((r) => r.entity.film!.y === 1999)).toBe(true);
  });

  it("puts what isn't out yet after what is", () => {
    const d = world([film(1, "Later", { d: "2999-01-01", y: 2999 }), film(2, "Old", { d: "1950-01-01" }), film(3, "Recent", { d: "2020-01-01" })]);
    expect(titles(look(d, { sort: "date" }))).toEqual(["Recent", "Old", "Later"]);
  });

  it("trusts a rating more when many people gave it", () => {
    const d = world([film(1, "Sixty votes", { va: 9.6, vc: 60 }), film(2, "Everybody", { va: 8.7, vc: 25000 })]);
    expect(titles(look(d, { sort: "rating" }))).toEqual(["Everybody", "Sixty votes"]);
  });

  it("shows more without moving what is already there", () => {
    const first = look(many, { limit: 20 }).recs;
    const more = look(many, { limit: 40, shown: first }).recs;
    expect(more.slice(0, 20)).toEqual(first);
    expect(new Set(more.map((r) => r.entity.key)).size).toBe(40);
  });

  it("finds a title by name even when it is answered or its genre is filtered out", () => {
    const d = world([film(1, "The Notebook", { g: ["Romance", "Drama"] }), film(2, "Cléo de 5 à 7", { dir: [0] })]);
    const s = emptyState();
    s.feedback["films:2"] = { key: "films:2", domain: "films", action: "loved", at: 1 };
    expect(titles(look(d, {}, s))).toEqual([]);
    expect(titles(look(d, { words: ["notebook"] }, s))).toEqual(["The Notebook"]);
    expect(titles(look(d, { words: ["varda"] }, s))).toEqual(["Cléo de 5 à 7"]);
  });

  it("puts a title before a namesake in the cast", () => {
    const d = world([film(1, "Something else", { cast: [1], vc: 90000 }), film(2, "Lee", { vc: 50 })]);
    expect(titles(look(d, { words: ["lee"] }))[0]).toBe("Lee");
  });

  it("tells a description from a name", () => {
    expect(["like Fauda but funnier, under 2h", "un thriller coréen après 2010", "comme Interstellar mais plus drôle"].every(describes)).toBe(true);
    expect(["the lord of the rings", "villeneuve", "vice versa"].some(describes)).toBe(false);
  });
});
