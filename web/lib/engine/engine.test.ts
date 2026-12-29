import { describe, expect, it } from "vitest";
import { type DomainData, filmEntity, QMatrix } from "../data";
import { emptyState, type State } from "../store";
import { normTitle } from "../text";
import type { Film } from "../types";
import { nextCard } from "./active";
import { inverseSPD, sampleBeta, solveSPD } from "./linalg";
import { buildProfile, gramMatrix } from "./profile";
import { ruleParse } from "./query";
import { mmr, recommend, sagaNext, scoreOne } from "./recommend";
import { cos, DEFAULT_W, FEATURES, leads, predict, sgdStep } from "./score";

// ------------------------------------------------------------------ fixtures
function rng(seed = 1) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

/** Two taste clusters (crime vs romance) in a tiny embedding space, int8-quantised like the real export. */
function world(n = 120, dim = 16): DomainData & { films: Film[] } {
  const r = rng(7);
  const crime = Array.from({ length: dim }, () => r() - 0.5);
  const romance = Array.from({ length: dim }, () => r() - 0.5);
  const films: Film[] = [];
  const q = new Int8Array(n * dim);
  const scale = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const isCrime = i % 2 === 0;
    const base = isCrime ? crime : romance;
    const v = base.map((b) => b + 0.15 * (r() - 0.5));
    const mx = Math.max(...v.map(Math.abs));
    scale[i] = mx / 127;
    v.forEach((x, j) => (q[i * dim + j] = Math.round(x / scale[i])));
    films.push({ id: i + 1, k: i % 4 < 2 ? "movie" : "tv", t: `Title ${i}`, y: 1990 + (i % 30), g: [isCrime ? "Crime" : "Drama"],
      kw: [isCrime ? "heist" : "love"], vc: 1000 - i * 5, pop: 50 - i / 3, rt: 90 + (i % 60), dir: [isCrime ? 1 + (i % 12) : 20 + (i % 12)] }); // a dozen directors per cluster
  }
  const emb = new QMatrix(q, scale, dim);
  const entities = films.map((f) => filmEntity(f));
  const norms = new Float32Array(n).map((_, i) => emb.norm(i));
  return { name: "films", label: "Films", entities, index: new Map(entities.map((e, i) => [e.key, i])), emb, norms,
    films, people: ["?", "Crime Director", "Romance Director"], collections: [], collectionOf: new Map(), cf: null, cfIndex: new Map(), cfReal: 0, subgenres: [] } as DomainData & { films: Film[] };
}

function withAnswers(answers: [number, "loved" | "liked" | "disliked" | "unknown"][]): State {
  const s = emptyState();
  s.settings.hideBlocked = false;
  answers.forEach(([i, action], k) => {
    const key = `films:${i + 1}`;
    s.feedback[key] = { key, domain: "films", action, at: k };
    s.history.push(s.feedback[key]);
  });
  return s;
}

// ------------------------------------------------------------------ tests
describe("linear algebra", () => {
  it("solves SPD systems and inverts", () => {
    const A = new Float64Array([4, 1, 1, 3]);
    const x = solveSPD(A, new Float64Array([1, 2]), 2);
    expect(4 * x[0] + x[1]).toBeCloseTo(1, 9);
    expect(x[0] + 3 * x[1]).toBeCloseTo(2, 9);
    const inv = inverseSPD(A, 2);
    expect(4 * inv[0] + 1 * inv[2]).toBeCloseTo(1, 9);
  });
  it("samples Beta with the right mean", () => {
    const r = rng(3);
    let m = 0;
    for (let i = 0; i < 4000; i++) m += sampleBeta(8, 2, r);
    expect(m / 4000).toBeCloseTo(0.8, 1);
  });
});

describe("int8 matrices", () => {
  it("dequantises to unit vectors with correct dot products", () => {
    const d = world(10, 8);
    const v = d.emb!.row(0);
    expect(Math.hypot(...v)).toBeCloseTo(1, 5);
    expect(d.emb!.dot(0, v) / d.norms[0]).toBeCloseTo(1, 4);
  });
});

describe("taste profile and ranking", () => {
  it("ranks the liked cluster first and explains it", () => {
    const d = world();
    const s = withAnswers([[0, "loved"], [2, "loved"], [4, "liked"], [1, "disliked"], [3, "disliked"]]);
    const p = buildProfile(d, s);
    expect(p.pos.length).toBe(3);
    expect(p.tagAff.get("crime")!).toBeGreaterThan(0);
    expect(p.tagAff.get("drama")!).toBeLessThan(0);
    const recs = recommend(d, s, { n: 10, explore: 0 });
    const crimeShare = recs.filter((r) => r.entity.film!.g![0] === "Crime").length / recs.length;
    expect(crimeShare).toBeGreaterThanOrEqual(0.8);
    expect(recs.every((r) => !s.feedback[r.entity.key])).toBe(true);
    expect(recs[0].why).toMatch(/Crime Director|Title|crime|tone/i);
  });

  it("rows of one page share scores: same results, and a new answer is taken into account", () => {
    const d = world();
    const s = withAnswers([[0, "loved"], [2, "loved"], [1, "disliked"]]);
    const keys = (st: State, filter?: (e: { film?: Film }) => boolean) => recommend(d, st, { n: 10, explore: 0, filter }).map((r) => r.entity.key);
    const first = keys(s);
    keys(s, (e) => e.film?.k === "tv"); // another row on the same memory fills the caches differently
    expect(keys(s)).toEqual(first); // cached scores give the same list
    const fresh = withAnswers([[0, "loved"], [2, "loved"], [1, "disliked"]]);
    expect(keys(fresh)).toEqual(first); // and so does a cold start on an equal memory
    const changed = withAnswers([[0, "disliked"], [2, "disliked"], [1, "loved"], [3, "loved"]]);
    expect(keys(changed)).not.toEqual(first); // a new memory is never served stale scores
  });

  it("predicts a higher match for the liked side", () => {
    const d = world();
    const s = withAnswers([[0, "loved"], [2, "loved"], [1, "disliked"]]);
    expect(scoreOne(d, s, 10).p).toBeGreaterThan(scoreOne(d, s, 11).p);
  });

  it("online learning moves the weights towards the answer", () => {
    const x = new Float32Array(FEATURES.length).fill(0.5);
    const before = predict(DEFAULT_W, x);
    let w = DEFAULT_W;
    for (let i = 0; i < 20; i++) w = sgdStep(w, x, 1, i);
    expect(predict(w, x)).toBeGreaterThan(before);
  });

  it("'no idea' answers carry no taste signal", () => {
    const d = world();
    const p = buildProfile(d, withAnswers([[0, "unknown"], [1, "unknown"]]));
    expect(p.anchors.length).toBe(0);
    expect(p.answered.size).toBe(2);
  });
});

describe("active learning deck", () => {
  it("never repeats an answered card", () => {
    const d = world();
    const s = withAnswers([[0, "loved"], [1, "liked"]]);
    for (let i = 0; i < 5; i++) expect(s.feedback[nextCard(d, s, new Set(), rng(i + 5))!.rec.entity.key]).toBeUndefined();
  });

  it("explores the unvisited cluster early on", () => {
    const d = world();
    const s = withAnswers([[0, "loved"], [2, "loved"], [4, "liked"], [6, "loved"], [8, "liked"]]); // all crime
    let romance = 0;
    for (let i = 0; i < 10; i++) if (nextCard(d, s, new Set(), rng(i + 1))!.rec.entity.film!.g![0] === "Drama") romance++;
    expect(romance).toBeGreaterThanOrEqual(5);
  });
});

describe("text & query parsing", () => {
  it("normalises titles exactly like the Python pipeline", () => {
    expect(normTitle("L'Histoire de Souleymane")).toBe("histoire de souleymane");
    expect(normTitle("LOL : Qui rit sort !")).toBe("lol qui rit sort");
    expect(normTitle("I, Robot")).toBe("i robot");
    expect(normTitle("Rocky II")).toBe("rocky 2");
  });
  it("parses a natural-language request", () => {
    const it2 = ruleParse("like Fauda but funnier, under 2h, on Netflix");
    expect(it2.anchors).toEqual(["Fauda"]);
    expect(it2.mood).toBe("laugh");
    expect(it2.maxRuntime).toBe(120);
    expect(it2.platforms).toEqual(["Netflix"]);
    expect(ruleParse("une série coréenne après 2015").kind).toBe("tv");
    expect(ruleParse("une série coréenne après 2015").language).toBe("ko");
    expect(ruleParse("film under 95 min").maxRuntime).toBe(95);
  });
});

describe("diversity", () => {
  it("never shows more than two titles by one director in a list", () => {
    const d = world();
    const s = withAnswers([[0, "loved"], [2, "loved"]]);
    const recs = recommend(d, s, { n: 20, explore: 0 });
    const per = new Map<number, number>();
    for (const r of recs) for (const p of r.entity.film!.dir ?? []) per.set(p, (per.get(p) ?? 0) + 1);
    expect(Math.max(...per.values())).toBeLessThanOrEqual(2);
  });
});

describe("shortcuts give the same answer as the long way", () => {
  it("diversity picks what comparing every title with every pick would", () => {
    const d = world();
    const r = rng(11);
    const pool = d.entities.map((_, row) => ({ row, p: r() })).sort((a, b) => b.p - a.p);
    const naive = (k: number, lambda: number) => {
      const chosen: typeof pool = [];
      const rest = [...pool];
      while (chosen.length < k) {
        const val = (x: { row: number; p: number }) => lambda * x.p - (1 - lambda) * chosen.reduce((m, c) => Math.max(m, cos(d, x.row, c.row)), 0);
        const window = rest.slice(0, 4 * k).map(val);
        chosen.push(...rest.splice(window.indexOf(Math.max(...window)), 1));
      }
      return chosen.map((x) => x.row);
    };
    expect(mmr(d, pool, 20, 0.6, (x) => x.p).map((x) => x.row)).toEqual(naive(20, 0.6));
  });

  it("the factors' gram matrix is YᵀY over the rated rows only", () => {
    const m = world(30, 8).emb!;
    const G = gramMatrix(m, 20);
    let want = 0;
    for (let i = 0; i < 20; i++) want += m.row(i, false)[2] * m.row(i, false)[5];
    expect(G[2 * 8 + 5]).toBeCloseTo(want, 4);
    expect(G[5 * 8 + 2]).toBe(G[2 * 8 + 5]);
  });
});

describe("links that mean something", () => {
  it("a series shot by many hands isn't credited to each of them", () => {
    const show = { id: 1, k: "tv", t: "Show", dir: [1, 2, 3] } as Film;
    expect(leads(show)).toEqual([]);
    expect(leads({ ...show, dir: [1] })).toEqual([1]);
    expect(leads({ ...show, k: "movie" })).toEqual([1, 2, 3]);
  });

  it("the next title of a saga is one you can watch", () => {
    const d = world(8) as ReturnType<typeof world> & { collections: unknown };
    d.films.forEach((f, i) => (f.d = i === 1 ? "2999-01-01" : "2001-01-01"));
    d.collections = [{ key: "a", name: "A", items: [1, 2, 3] }, { key: "b", name: "B", items: [5, 2, 999] }];
    // the second is announced only, the third exists; in the other saga nothing is left but announcements
    expect([...sagaNext(d as never, withAnswers([[0, "loved"], [4, "liked"]]))]).toEqual(["films:3"]);
  });
});
