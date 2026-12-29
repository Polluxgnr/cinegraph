import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { type FilmData, filmEntity, norms, QMatrix } from "./data";
import { arrange, buildFeed, type Upcoming } from "./feed";
import { type Action, emptyState, type State } from "./store";
import { titlesOf } from "./text";
import type { Film } from "./types";
import { findWide, mine, rankRows, rowEntity, toFilm, wideWords, type WideRow, withWide } from "./wide";

const FILMS = [
  { id: 1, k: "movie", t: "Rama", y: 2020, d: "2020-01-01", vc: 900, g: ["Drama"], coll: "tmdb:55", dir: [0], x: { tm: 11 } },
  { id: 2, k: "movie", t: "Rama 3", y: 2027, d: "2027-05-01", g: ["Drama"], coll: "tmdb:55", x: { tm: 12 } },
  { id: 3, k: "tv", t: "Show", y: 2020, d: "2020-01-01", vc: 500, g: ["Drama"], ns: 1 },
  { id: 4, k: "movie", t: "Coming", y: 2027, d: "2027-03-01", dir: [1], cast: [0], g: ["Drama"] },
] as Film[];

function data(): FilmData {
  const entities = FILMS.map((f) => filmEntity(f));
  const emb = new QMatrix(new Int8Array([10, 0, 0, 10, 5, 5, 3, 4]), new Float32Array(4).fill(0.1), 2);
  const collections = [{ key: "tmdb:55", name: "Rama", items: [1, 2] }];
  return { name: "films", label: "Films", films: FILMS, entities, index: new Map(entities.map((e, i) => [e.key, i])), emb, norms: norms(emb), people: ["Agnès Varda", "Denis Villeneuve"],
    collections, collectionOf: new Map(collections.map((c) => [c.key, c])), cf: null, cfIndex: new Map(), cfReal: 0, subgenres: [] } as FilmData;
}

function memory(answers: [number, Action][], following: Record<string, 1 | -1> = {}): State {
  const s = emptyState();
  for (const [id, action] of answers) s.feedback[`films:${id}`] = { key: `films:${id}`, domain: "films", action, at: 1 };
  s.settings.following = following;
  return s;
}

const row = (id: number, t: string, votes = 0, tf: string | 0 = 0, ot: string | 0 = 0): WideRow => [id, 0, t, tf, 2000, votes, 0, ot];

describe("wide search", () => {
  it("cuts words like the pipeline does", () => {
    expect(wideWords("L'Étranger, le Cœur")).toEqual(["etranger", "coeur"]);
    expect(wideWords("It")).toEqual(["it"]);
    expect(wideWords("今際の国")).toEqual([]);
  });

  it("wants every word, takes starts of words, and puts the exact title before the famous one", () => {
    const rows = [row(1, "Heat Wave", 900), row(2, "Heat", 5), row(3, "Dead Heat", 50), row(4, "Cold", 9000), row(2, "Heat", 5)];
    expect(rankRows(rows, "heat", 10).map((r) => r[0])).toEqual([2, 1, 3]);
    expect(rankRows(rows, "dea he", 10).map((r) => r[0])).toEqual([3]);
    expect(rankRows(rows, "heat cold", 10)).toEqual([]);
    expect(rankRows([row(7, "Day of Wrath", 3, "Jour de colère", "Vredens Dag")], "vredens", 5)).toHaveLength(1);
  });

  it("makes a poster out of a search row", () => {
    expect(rowEntity([9, 1, "Show", "Série", 0, 3, "/p.jpg"])).toMatchObject({ key: "films:9", image: "https://image.tmdb.org/t/p/w342/p.jpg", film: { k: "tv", y: undefined } });
  });
});

describe("a wide title joins the catalogue", () => {
  const wide = { id: 50, k: "movie" as const, t: "Rama 2", y: 2023, d: "2023-01-01", coll: "tmdb:55", x: { tm: 99 }, pi: { "700": 0 }, e: btoa(String.fromCharCode(127, 0)),
    cast: [[800, "Unknown", "Lead", null]] as [number, string, string, null][], crew: [[700, "Agnès Varda", "Director, Writer", null], [701, "Nobody", "Music", null]] as [number, string, string, null][] };

  it("with its people, its vector and its place in the saga, and leaves the first catalogue untouched", () => {
    const d = data();
    const w = withWide(d, [wide]);
    expect(d.entities).toHaveLength(4);
    expect(w.index.get("films:50")).toBe(4);
    expect(w.films[4]).toMatchObject({ dir: [0], wri: [0], full: true, credits: { cast: [[800, "Unknown", "Lead", null]] } });
    expect(w.films[4].mus).toBeUndefined();
    expect(w.emb!.rows).toBe(5);
    expect([...w.emb!.row(4)]).toEqual([1, 0]);
    expect(w.norms[4]).toBeCloseTo(127);
    expect([...w.norms.slice(0, 4)]).toEqual([...d.norms]);
    expect(w.collectionOf.get("tmdb:55")!.items).toEqual([1, 50, 2]);
    expect(d.collectionOf.get("tmdb:55")!.items).toEqual([1, 2]);
    expect(withWide(w, [wide])).toBe(w); // twice is once
  });

  it("stays neutral without a vector", () => {
    const w = withWide(data(), [{ ...wide, e: undefined }]);
    expect(w.norms[4]).toBe(1);
    expect(w.emb!.dot(4, new Float32Array([1, 1]))).toBe(0);
  });

  it("keeps its links", () => {
    expect(toFilm(wide).links?.tmdb).toBe("https://www.themoviedb.org/movie/99");
  });
});

describe("matching an imported history", () => {
  it("knows a film by all its names", () => {
    expect(titlesOf(filmEntity({ id: 9, k: "movie", t: "Arrival", tf: "Premier Contact" } as Film))).toEqual(expect.arrayContaining(["arrival", "premier contact"]));
  });

  it("asks for the exact title, and the year when there is one", async () => {
    const rows = [row(70, "Quuxville", 5), [71, 0, "Quuxville", 0, 1974, 50, 0, 0], row(72, "Quuxville Nights", 900)];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (/manifest/.test(url) ? new Response(JSON.stringify({ domains: { films: { wide_shards: 4 } } })) : new Response(gzipSync(JSON.stringify(rows))))));
    expect(await findWide("quuxville", false)).toBe("films:71"); // the best known
    expect(await findWide("Quuxville", false, 2001)).toBe("films:70");
    expect(await findWide("Quuxville", false, 1950)).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it("lists what is yours: answers and lists, not the titles you don't know", () => {
    const s = memory([[1, "liked"], [2, "unknown"]]);
    s.lists["films:60"] = { key: "films:60", domain: "films", status: "want", added: 1 } as never;
    expect(mine(s)).toEqual(["films:1", "films:60"]);
  });
});

describe("release feed", () => {
  const now = Date.UTC(2027, 1, 1);
  const up: Upcoming = {
    titles: [{ id: 2, d: "2027-05-01" }, { id: 4, d: "2027-03-10", fr: 1 }],
    seasons: [{ id: 3, s: 2, d: "2027-02-20" }],
    wide: [
      { id: 60, k: "movie", t: "Small one", d: "2027-01-10", p: [[1, "Director"]] },
      { id: 61, k: "movie", t: "Someday", p: [[1, ""]] },
      { id: 62, k: "movie", t: "Too old", d: "2026-01-10", p: [[1, "Director"]] },
      { id: 63, k: "movie", t: "Spin-off", d: "2027-06-01", saga: [1] },
    ],
  };
  const reasons = (s: State) => Object.fromEntries(buildFeed(data(), s, up, now).map((x) => [x.e.title, x.reason]));

  it("says who you follow, and in which role", () => {
    const got = reasons(memory([], { "Denis Villeneuve": 1 }));
    expect(got["Coming"]).toEqual({ kind: "person", name: "Denis Villeneuve", as: "director" });
    expect(got["Small one"]).toMatchObject({ as: "director" });
    expect(got["Someday"]).toMatchObject({ as: "cast" });
    expect(got["Too old"]).toBeUndefined();
  });

  it("follows the sagas and series you've seen, not those you disliked", () => {
    const got = reasons(memory([[1, "liked"], [3, "loved"]]));
    expect(got["Rama 3"]).toEqual({ kind: "saga", after: "Rama" });
    expect(got["Spin-off"]).toEqual({ kind: "saga", after: "Rama" });
    expect(got["Show"]).toEqual({ kind: "season", n: 2 });
    const no = reasons(memory([[1, "disliked"], [3, "dropped"]]));
    expect(no["Spin-off"]).toBeUndefined();
    expect(no["Show"]).toBeUndefined();
  });

  it("leaves out whoever you avoid, even next to someone you follow", () => {
    expect(reasons(memory([], { "Denis Villeneuve": 1, "Agnès Varda": -1 }))["Coming"]).toBeUndefined();
  });

  it("wants more than a good score for a language you have never watched", () => {
    const score = (lang: string, answers: [number, Action][] = []) => {
      const d = data();
      const films = d.films.map((f) => (f.id === 4 ? { ...f, lang, va: 9.9, vc: 90000, ir: 9.9, ic: 900000 } : { ...f, lang: "ko" }));
      const entities = films.map((f) => filmEntity(f));
      return buildFeed({ ...d, films, entities }, memory(answers), up, now).find((x) => x.e.key === "films:4")?.reason.kind;
    };
    expect(score("en")).toBe("taste");
    expect(score("ko")).toBeUndefined();
    expect(score("ko", [[3, "loved"]])).toBe("taste");
  });

  it("leaves out what you've seen or turned down", () => {
    const got = reasons(memory([[4, "never"], [60, "liked"]], { "Denis Villeneuve": 1 }));
    expect(got["Coming"]).toBeUndefined();
    expect(got["Small one"]).toBeUndefined();
  });

  it("puts what is close first, a followed director before a mere good score, and what has no date last", () => {
    const got = arrange(buildFeed(data(), memory([[1, "liked"]], { "Denis Villeneuve": 1 }), up, now), now);
    expect(got.map((x) => x.e.title)).toEqual(["Coming", "Rama 3", "Small one", "Spin-off", "Someday"]);
    const out = (title: string, date: string, kind: "taste" | "listed") => ({ e: { title }, date, fr: true, reason: kind === "taste" ? { kind, p: 0.9 } : { kind } }) as never;
    expect(arrange([out("Good score", "2027-01-30", "taste"), out("On my list", "2027-01-05", "listed")], now).map((x) => x.e.title)).toEqual(["On my list", "Good score"]);
  });
});
