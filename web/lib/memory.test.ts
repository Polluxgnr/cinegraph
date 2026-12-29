import { beforeEach, describe, expect, it } from "vitest";
import { netflixDates, netflixTitles } from "./imports";
import { letterboxdFilms } from "./io";
import { merge, revive, same } from "./merge";
import { emptyState, type Feedback, forgetAnswer, getState, markSeen, migrate, recordFeedback, recordMany, removeCustom, replaceState, restoreState, setList, setNote, type State, undoLast, update } from "./store";
import { strip } from "./sync";

const row = (key: string, action: Feedback["action"], at: number, source = "swipe"): Feedback => ({ key, domain: key.split(":")[0], action, at, source });
const list = (key: string, status: "want" | "watching" | "done", added: number, updated?: number) => ({ key, domain: "films", added, status, updated });

beforeEach(() => replaceState(emptyState()));

describe("merging two memories", () => {
  it("pairing an empty device keeps everything, whichever changed last", () => {
    const old: State = { ...emptyState(), updatedAt: 100 };
    old.progress["films:1"] = { season: 2, episode: 3, updated: 90 };
    old.imports.netflix = { at: 80, summary: "120 films" };
    old.learned = { ranker: { films: { w: [1, 2], n: 300, v: 7 } }, arms: { films: { noir: [4, 1] } } };
    old.spotify = { connectedAt: 70, topArtists: [], topTracks: [], playlists: [] };
    old.saves = { at: 60, cats: [], posts: [], recs: [], toolUrls: {} };
    const fresh: State = { ...emptyState(), updatedAt: 999 }; // a phone just opened: the newer side, and empty
    for (const m of [merge(old, fresh), merge(fresh, old)]) {
      expect(m.progress["films:1"].episode).toBe(3);
      expect(m.imports.netflix.summary).toBe("120 films");
      expect(m.learned).toEqual(old.learned);
      expect(m.spotify?.connectedAt).toBe(70);
      expect(m.saves?.at).toBe(60);
    }
  });

  it("each episode reached, list status and import comes from the side that changed it last", () => {
    const a = emptyState(), b = emptyState();
    a.progress = { x: { season: 1, episode: 9, updated: 20 }, y: { season: 1, episode: 1, updated: 5 } };
    b.progress = { x: { season: 1, episode: 4, updated: 10 }, y: { season: 1, episode: 2, updated: 6 } };
    a.lists = { x: list("x", "want", 1) };
    b.lists = { x: list("x", "done", 1, 50) };
    for (const m of [merge(a, b), merge(b, a)]) {
      expect([m.progress.x.episode, m.progress.y.episode]).toEqual([9, 2]);
      expect(m.lists.x.status).toBe("done");
    }
  });

  it("weights learned by the current engine beat more answers learned by an older one", () => {
    const a = emptyState(), b = emptyState();
    a.learned = { ranker: { films: { w: [1], n: 500, v: 6 } }, arms: { films: { a: [1, 1] } } };
    b.learned = { ranker: { films: { w: [2], n: 20, v: 7 } }, arms: { films: { b: [1, 1] } } };
    expect(merge(a, b).learned).toEqual(b.learned);
  });

  it("changes nothing the second time, and says so", () => {
    const a = emptyState(), b = emptyState();
    a.history = [row("films:1", "loved", 5), row("films:2", "want", 3)];
    a.feedback = { "films:1": a.history[0], "films:2": a.history[1] };
    b.history = [row("films:3", "ok", 4)];
    b.feedback = { "films:3": b.history[0] };
    const once = merge(a, b);
    expect(same(merge(once, b), once)).toBe(true);
    expect(same(merge(b, once), once)).toBe(true);
    expect(same(once, a)).toBe(false);
  });

  it("an answer taken back elsewhere leaves the one before it", () => {
    const a = emptyState();
    a.history = [row("films:1", "want", 5), row("films:1", "loved", 9)];
    a.feedback = { "films:1": a.history[1] };
    const b = emptyState();
    b.deleted = { "hist:films:1|9": 10 };
    expect(merge(a, b).feedback["films:1"].action).toBe("want");
  });

  it("a comment deleted on one device stays deleted", () => {
    setNote("films:1", "films", "great");
    const before = structuredClone(getState());
    setNote("films:1", "films", "");
    expect(merge(before, getState()).notes).toEqual({});
  });

  it("an item you removed doesn't come back through its answers", () => {
    const id = "brands:custom:1";
    update((s) => { s.custom.push({ id, domain: "brands", title: "x", tags: [], created: 1, source: "manual" }); });
    recordFeedback(row(id, "want", 2));
    const before = structuredClone(getState());
    removeCustom(id);
    const m = merge(before, getState());
    expect([m.custom.length, m.feedback[id], m.lists[id]]).toEqual([0, undefined, undefined]);
  });
});

describe("your answers", () => {
  it("an import never replaces what you said, but completes what had no opinion", () => {
    recordFeedback(row("films:1", "loved", 100));
    recordFeedback(row("films:2", "seen", 100, "library"));
    recordFeedback(row("films:3", "want", 100));
    recordFeedback(row("films:4", "want", 100));
    const file = [row("films:1", "ok", 200, "netflix"), row("films:2", "liked", 50, "netflix"), row("films:3", "ok", 200, "netflix"), row("films:4", "ok", 50, "netflix"), row("films:5", "ok", 50, "netflix")];
    expect(recordMany(file)).toBe(3);
    expect([1, 2, 3, 4, 5].map((i) => getState().feedback[`films:${i}`].action)).toEqual(["loved", "liked", "ok", "want", "ok"]);
    expect(getState().lists["films:3"].status).toBe("done");
    expect(recordMany(file)).toBe(0); // the same file again
  });

  it("un-ticking a poster gives back the wish and its place in the list", () => {
    recordFeedback(row("films:1", "want", 100));
    markSeen(["films:1"], "films");
    expect(getState().lists["films:1"].status).toBe("done");
    forgetAnswer("films:1");
    expect(getState().feedback["films:1"].action).toBe("want");
    expect(getState().lists["films:1"].status).toBe("want");
    expect(getState().history).toHaveLength(1);
  });

  it("wanting again something you finished puts it back in the list", () => {
    setList("films:1", "films", "done");
    recordFeedback(row("films:1", "want", Date.now() + 1));
    expect(getState().lists["films:1"].status).toBe("want");
  });

  it("undo takes back the last card of this deck, with what it did to the list", () => {
    recordFeedback(row("films:1", "want", 100));
    recordFeedback(row("films:1", "never", 110));
    recordFeedback(row("music:9", "loved", 120));
    recordMany([row("films:7", "ok", 130, "netflix")]);
    expect(getState().lists["films:1"]).toBeUndefined();
    expect(undoLast("films")?.action).toBe("never");
    expect(getState().lists["films:1"].status).toBe("want");
    expect(undoLast("films")?.action).toBe("want");
    expect(getState().lists["films:1"]).toBeUndefined();
    expect(undoLast("films")).toBeNull();
    expect(Object.keys(getState().feedback).sort()).toEqual(["films:7", "music:9"]);
  });

  it("the list restored by undo survives the deletion mark when devices meet", () => {
    recordFeedback(row("films:1", "want", Date.now() - 10));
    recordFeedback(row("films:1", "never", Date.now() - 5));
    const other = structuredClone(getState());
    undoLast("films");
    expect(merge(getState(), other).lists["films:1"]?.status).toBe("want");
  });
});

describe("backups", () => {
  it("brings back what was deleted since, and keeps the answers given since", () => {
    recordFeedback(row("films:1", "loved", 100));
    setList("films:2", "films", "want");
    const file = JSON.parse(JSON.stringify(strip(getState())));
    forgetAnswer("films:1");
    setList("films:2", "films", null);
    recordFeedback(row("films:3", "liked", 300));
    const elsewhere = structuredClone(getState()); // another device holds the same deletions
    expect(restoreState(file)).toBe(1);
    const m = merge(getState(), elsewhere);
    expect(Object.keys(m.feedback).sort()).toEqual(["films:1", "films:3"]);
    expect(m.lists["films:2"].status).toBe("want");
  });

  it("refuses a file that isn't a backup, and repairs a damaged one", () => {
    for (const bad of [null, [], {}, { history: [] }, "x"]) expect(() => restoreState(bad)).toThrow();
    const s = migrate({ history: [null, { key: "films:1", at: 1 }] as never, lists: null as never, trips: "x" as never });
    expect([s.history.length, s.lists, s.trips]).toEqual([1, {}, []]);
  });

  it("never carries a token", () => {
    update((s) => Object.assign(s.settings, { gistToken: "t", anthropicKey: "k", sealed: "x" }));
    expect(JSON.stringify(strip(getState()))).not.toMatch(/"(gistToken|anthropicKey|sealed)"/);
  });

  it("leaves alone what wasn't deleted", () => {
    const s = emptyState();
    s.history = [row("films:1", "ok", 5)];
    expect(revive(s, {}).history[0]).toBe(s.history[0]);
  });
});

describe("Letterboxd", () => {
  it("gives one answer per film: stars, else a heart, else simply seen", () => {
    const f = (Name: string, more = {}) => ({ Name, Year: "2000", Date: "2024-01-02", ...more });
    const out = letterboxdFilms({
      watched: [f("A"), f("B"), f("C"), f("D")],
      ratings: [f("A", { Rating: "2" }), f("D", { Rating: "3.5" })],
      likes: [f("B"), f("D")],
      watchlist: [f("C"), f("E")],
    });
    expect(Object.fromEntries(out.map((x) => [x.name, x.action]))).toEqual({ A: "disliked", B: "loved", C: "seen", D: "loved", E: "want" });
  });
});

describe("Netflix", () => {
  it("reads both date orders", () => {
    const day = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);
    expect(netflixDates(["25/12/2025", "01/02/2026"])).toEqual([day(2025, 12, 25), day(2026, 2, 1)]);
    expect(netflixDates(["12/25/25", "1/2/26"])).toEqual([day(2025, 12, 25), day(2026, 1, 2)]);
  });
  it("tells a film in two parts from a series in parts", () => {
    const at = 1;
    const { shows, films } = netflixTitles(["Dune: Part Two", "Money Heist: Part 2: Episode 1", "Money Heist: Part 2: Episode 2", "Dark: Season 1: Secrets", "Heat"].map((title) => ({ title, at })), (t) => t === "Dune: Part Two");
    expect([...films.keys()]).toEqual(["Dune: Part Two", "Heat"]);
    expect([...shows].map(([n, s]) => [n, s.episodes])).toEqual([["Money Heist", 2], ["Dark", 1]]);
  });
});
