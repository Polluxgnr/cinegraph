import { describe, expect, it, vi } from "vitest";
import type { FilmData } from "./data";
import { filmEntity } from "./data";
import { recommend } from "./engine/recommend";
import { swipeMatcher } from "./engine/swipeFilter";
import { clearPassed, countShown, fatigue, notePassed, passed, pruneSignals } from "./interest";
import { isOut, libraryCsv, libraryStats, likelySeen, matchTitles, owned, sagaRows, sortOwned, unrated } from "./library";
import { type Action, emptyState, type State } from "./store";
import { subGenreCounts } from "./subgenres";
import { merge } from "./merge";
import type { Film } from "./types";

const FILMS: Film[] = [
  { id: 1, k: "movie", t: "First", y: 2001, d: "2001-01-01", rt: 120, vc: 9000, g: ["Crime"], sg: [0], x: { tm: 11 } },
  { id: 2, k: "movie", t: "Second", y: 2003, d: "2003-01-01", rt: 100, vc: 5000, g: ["Crime"], sg: [0, 1], x: { tm: 12 } },
  { id: 3, k: "movie", t: "Third, the \"last\"", y: 2999, d: "2999-01-01", rt: 90, vc: 0, g: ["Crime"] },
  { id: 4, k: "tv", t: "Show", y: 2010, d: "2010-01-01", vc: 40, g: ["Drama"], sg: [1] },
  { id: 5, k: "movie", t: "Other A", y: 2011, d: "2011-01-01", rt: 95, vc: 20000, g: ["Drama"] },
  { id: 6, k: "movie", t: "Other B", y: 2012, d: "2012-01-01", rt: 95, vc: 100, g: ["Drama"] },
] as Film[];
const entities = FILMS.map((f) => filmEntity(f));
const collections = [{ key: "a", name: "Trilogy", items: [1, 2, 3] }, { key: "b", name: "Pair", items: [5, 6] }];
const d = {
  name: "films", label: "Films", films: FILMS, entities, index: new Map(entities.map((e, i) => [e.key, i])), emb: null, norms: new Float32Array(0), people: [],
  collections, collectionOf: new Map(collections.map((c) => [c.key, c])), cf: null, cfIndex: new Map(), cfReal: 0,
  subgenres: [{ id: "heist", family: "Thriller & crime", label: "Heist" }, { id: "space", family: "Science fiction", label: "Space" }],
} as unknown as FilmData;

function memory(answers: [number, Action, Partial<State["feedback"][string]>?][]): State {
  const s = emptyState();
  answers.forEach(([id, action, extra], i) => {
    const key = `films:${id}`;
    s.feedback[key] = { key, domain: "films", action, at: Date.UTC(2026, 0, 1 + i), ...extra };
    s.history.push(s.feedback[key]);
  });
  return s;
}

describe("library", () => {
  it("holds what you've seen, not what you want or never heard of", () => {
    const s = memory([[1, "loved"], [2, "seen"], [4, "want"], [5, "unknown"]]);
    expect(owned(d, s).map((x) => x.e.title).sort()).toEqual(["First", "Second"]);
    expect(libraryStats(owned(d, s))).toEqual({ films: 2, series: 0, hours: 4, unrated: 1 });
  });

  it("sorts by your rating, a ticked title last", () => {
    const s = memory([[2, "seen"], [1, "ok"], [4, "liked"], [5, "disliked", { rating: 5 }]]);
    expect(sortOwned(owned(d, s), "mine").map((x) => x.e.title)).toEqual(["Other A", "Show", "First", "Second"]);
  });

  it("exports a CSV a spreadsheet reads safely", () => {
    const s = memory([[1, "loved"], [2, "seen", { source: "library" }]]);
    const csv = libraryCsv(sortOwned(owned(d, s), "year"), { "films:1": { text: '=SUM(1), "quoted"\nline', at: 0, domain: "films" } });
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("tmdbID,Title,Year,Type,Rating,WatchedDate,Review");
    expect(lines[1]).toBe("12,Second,2003,film,,,"); // ticked in bulk: neither a rating nor a date is made up
    expect(csv).toContain('11,First,2001,film,4.5,2026-01-01,"\'=SUM(1), ""quoted""\nline"');
  });

  it("offers the titles most people know first, never one that isn't out or already answered", () => {
    expect(likelySeen(d, memory([[1, "loved"]])).map((e) => e.title)).toEqual(["Other A", "Second", "Other B", "Show"]);
    expect(isOut(entities[2])).toBe(false);
  });
});

describe("poster wall", () => {
  it("finds a title by any of its words, accents and case aside, answered ones too", () => {
    const s = memory([[1, "loved"]]);
    expect(matchTitles(d, s, "othér", 10).map((e) => e.title)).toEqual(["Other A", "Other B"]);
    expect(matchTitles(d, s, "FIRST", 10).map((e) => e.title)).toEqual(["First"]);
    expect(matchTitles(d, s, "  ", 10)).toEqual([]);
    expect(matchTitles(d, s, "other", 1)).toHaveLength(1);
  });

  it("queues what you've just ticked, then the older ones without a verdict", () => {
    const s = memory([[1, "seen"], [2, "seen"], [4, "loved"], [5, "seen"], [6, "want"]]);
    expect(unrated(d, s, ["films:1"])).toEqual(["films:1", "films:5", "films:2"]);
    expect(unrated(d, memory([]))).toEqual([]);
  });

  it("puts the posters you left alone away for four months", () => {
    const disk = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => disk.set(k, v), removeItem: (k: string) => disk.delete(k) });
    notePassed(["films:1"], 100);
    notePassed(["films:2"], 200);
    expect([...passed(210)].sort()).toEqual(["films:1", "films:2"]);
    expect([...passed(230)]).toEqual(["films:2"]);
    clearPassed();
    expect(passed(210).size).toBe(0);
    vi.unstubAllGlobals();
  });
});

describe("sagas", () => {
  it("counts only what is out, started sagas first", () => {
    const s = memory([[1, "seen"]]);
    const rows = sagaRows(d, s);
    expect(rows.map((r) => [r.c.name, r.seen, r.out])).toEqual([["Trilogy", 1, 2], ["Pair", 0, 2]]);
    expect(sagaRows(d, s, "started").map((r) => r.c.name)).toEqual(["Trilogy"]);
    expect(sagaRows(d, s, "todo").map((r) => r.c.name)).toEqual(["Pair"]);
  });
  it("is finished once every released entry is seen", () => {
    const s = memory([[1, "seen"], [2, "disliked"]]);
    expect(sagaRows(d, s, "done").map((r) => r.c.name)).toEqual(["Trilogy"]);
    expect(sagaRows(d, s, "started")).toEqual([]);
  });
  it("is found by one of its titles", () => {
    expect(sagaRows(d, memory([]), "all", "other b").map((r) => r.c.name)).toEqual(["Pair"]);
    expect(sagaRows(d, memory([]), "all", "nope")).toEqual([]);
  });
});

describe("sub-genres", () => {
  it("filters on any of the chosen ones, ignoring ids this catalogue doesn't have", () => {
    const pass = (sub: string[]) => entities.filter(swipeMatcher({ sub }, [], d)!).map((e) => e.title);
    expect(pass(["heist"])).toEqual(["First", "Second"]);
    expect(pass(["heist", "space"])).toEqual(["First", "Second", "Show"]);
    expect(pass(["gone"])).toEqual([]);
  });
  it("counts within a genre", () => {
    expect(subGenreCounts(d)).toEqual([2, 2]);
    expect(subGenreCounts(d, "Crime")).toEqual([2, 1]);
  });
});

describe("live reactions", () => {
  const DAY = 864e5;
  it("forgets signals after two weeks and caps how many it keeps", () => {
    const now = 1000 * DAY;
    const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`films:${i}`, { v: 0.25, at: now - i * 1000 }]));
    const kept = pruneSignals({ ...many, old: { v: 1, at: now - 15 * DAY } }, now);
    expect(Object.keys(kept)).toHaveLength(60);
    expect(kept.old).toBeUndefined();
    expect(kept["films:0"]).toBeDefined();
  });

  it("counts a title once a day and lets it step back from the fourth day", () => {
    let shown = {};
    for (const day of [1, 1, 2, 3]) shown = countShown(shown, ["films:1"], day);
    expect(fatigue(shown, 3).size).toBe(0); // the third day itself
    expect(fatigue(shown, 4).get("films:1")).toBeCloseTo(0.05);
    expect(fatigue(shown, 20).size).toBe(0); // it had a rest
    expect(countShown(shown, [], 20)).toEqual({});
  });

  it("a tired title goes down the list, its match stays the same", () => {
    const s = memory([]);
    s.settings.hideBlocked = false;
    const list = (tired?: Map<string, number>) => recommend(d, s, { n: 6, explore: 0, diversity: 1, noCaps: true, tired });
    const first = list()[0];
    const after = list(new Map([[first.entity.key, 0.5]]));
    expect(after[0].entity.key).not.toBe(first.entity.key);
    expect(after.find((r) => r.entity.key === first.entity.key)!.p).toBeCloseTo(first.p);
  });

  it("sync keeps the latest signal of each title from both devices", () => {
    const now = Date.now();
    const a = { ...emptyState(), signals: { x: { v: 0.25, at: now - 10 }, y: { v: 0.4, at: now } } };
    const b = { ...emptyState(), signals: { x: { v: 0.4, at: now } } };
    expect(merge(a, b).signals).toEqual({ x: { v: 0.4, at: now }, y: { v: 0.4, at: now } });
    expect(merge(b, a).signals).toEqual(merge(a, b).signals);
  });
});
