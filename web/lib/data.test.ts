import { describe, expect, it } from "vitest";
import { decodeCols, fromColumns, mergeExtras } from "./data";
import type { Film } from "./types";

describe("catalogue by column", () => {
  it("rebuilds one object per film and leaves missing fields out", () => {
    const films = fromColumns({ n: 2, cols: { id: [1, 2], t: ["Alien", "Heat"], y: [1979, null], g: [["Horror"], null] } });
    expect(films).toEqual([{ id: 1, t: "Alien", y: 1979, g: ["Horror"] }, { id: 2, t: "Heat" }]);
    expect("y" in films[1]).toBe(false);
  });
});

describe("catalogue core file", () => {
  it("word lists stored as dictionary indexes come back as words", () => {
    const core = { n: 3, cols: { t: ["A", "B", "C"], kw: { d: ["heist", "love", "space"], i: [[0, 2], null, [1]] } } };
    const films = fromColumns(decodeCols(core));
    expect(films[0].kw).toEqual(["heist", "space"]);
    expect(films[1].kw).toBeUndefined();
    expect(films[2]).toMatchObject({ t: "C", kw: ["love"] });
  });
});

describe("film links, whichever file comes first", () => {
  const extras = { x: [{ tm: 157336, wd: "Q13417189" }], bd: ["/b.jpg"] };
  it("details before extras: the Wikidata and TMDB links still arrive", () => {
    // what filmDetails leaves behind when it wins the race
    const f = { id: 1, k: "movie", t: "X", full: true, jw: "https://example.org/watch", x: { im: "tt1" }, links: { imdb: "https://www.imdb.com/title/tt1/" } } as unknown as Film;
    mergeExtras([f], extras);
    expect(f.links).toMatchObject({ wikidata: "https://www.wikidata.org/wiki/Q13417189", tmdb: "https://www.themoviedb.org/movie/157336", imdb: "https://www.imdb.com/title/tt1/", justwatch: "https://example.org/watch" });
    expect(f.bd).toBe("https://image.tmdb.org/t/p/w780/b.jpg");
  });
  it("a title without extras is left alone", () => {
    const f = { id: 1, k: "movie", t: "X" } as Film;
    mergeExtras([f], { x: [null] });
    expect(f.links).toBeUndefined();
  });
});
