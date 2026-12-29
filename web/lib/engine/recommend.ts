/**
 * Ranking for any domain:
 *   candidates (everything you haven't answered, hard filters applied)
 *   -> features + learned logistic ranker  -> "match" probability and predicted stars
 *   -> MMR diversity on embeddings -> Thompson-sampling exploration slots -> explanations
 */
import { isFilmData, type DomainData, type FilmData } from "../data";
import { t } from "../i18n";
import { isDone, type State } from "../store";
import type { Entity, Film } from "../types";
import { sampleBeta } from "./linalg";
import { buildProfile, type Profile } from "./profile";
import { blend, cos, type Ctx, explain, features, honest, leads, makeCtx, predict, prior, quickScore, stars, weights, type Scored } from "./score";

export interface Rec {
  entity: Entity;
  p: number; // match probability
  stars: number; // predicted rating
  why: string;
  explore: boolean;
  scored: Scored;
}

export interface RecOptions {
  n?: number;
  filter?: (e: Entity) => boolean;
  includeAnswered?: boolean;
  includeListed?: boolean;
  explore?: number; // share of exploration slots
  diversity?: number; // MMR lambda (1 = none)
  boost?: Map<string, number>; // extra score (NL queries)
  auteurCap?: boolean; // at most two titles per director / creator (default on)
  noCaps?: boolean; // searches: show every match, no saga or director cap
  tired?: Map<string, number>; // titles shown often without a click step back by this much
  genreSlot?: boolean; // keep your favourite genre in the first rows (default on)
}

const POS = new Set(["loved", "fav", "liked"]);

/** How many titles carry each genre, counted once per catalogue. */
const counted = new WeakMap<Film[], Map<string, number>>();
function genreCounts(films: Film[]): Map<string, number> {
  let base = counted.get(films);
  if (base) return base;
  counted.set(films, (base = new Map()));
  for (const f of films) for (const g of f.g ?? []) base.set(g, (base.get(g) ?? 0) + 1);
  return base;
}

/** Your favourite genre: the one you like far more often than the catalogue offers it (needs a few likes). */
export function favouriteGenre(d: DomainData, s: State): string | undefined {
  if (!isFilmData(d)) return undefined;
  const liked = Object.values(s.feedback).filter((f) => f.domain === d.name && POS.has(f.action));
  if (liked.length < 12) return undefined;
  const mine = new Map<string, number>();
  for (const fb of liked) for (const g of d.entities[d.index.get(fb.key) ?? -1]?.film?.g ?? []) mine.set(g, (mine.get(g) ?? 0) + 1);
  const base = genreCounts(d.films);
  let best: string | undefined, bl = 1.6;
  for (const [g, n] of mine) {
    if (n < 5) continue;
    const lift = n / liked.length / ((base.get(g) ?? 1) / d.films.length);
    if (lift > bl) [best, bl] = [g, lift];
  }
  return best;
}

/** The sub-genres you like far more than the rest of what you've rated, best first; needs a few likes in each. */
export function favouriteSubGenres(d: FilmData, s: State, n: number): FilmData["subgenres"] {
  const aff = context(d, s).p.sub ?? new Map<number, number>();
  const likes = new Map<number, number>();
  for (const a of context(d, s).p.pos) for (const g of d.films[a.row].sg ?? []) likes.set(g, (likes.get(g) ?? 0) + 1);
  return [...aff].filter(([g, v]) => v > 0.25 && (likes.get(g) ?? 0) >= 4 && d.subgenres[g] && d.subgenres[g].family !== "Style")
    .sort((a, b) => b[1] - a[1]).slice(0, n).map(([g]) => d.subgenres[g]);
}

/** Next entry you can watch in every saga you've started: the ones still to come are for the releases row. */
export function sagaNext(d: FilmData, s: State): Set<string> {
  const out = new Set<string>();
  const today = new Date().toISOString().slice(0, 10);
  const isOut = (key: string) => { const row = d.index.get(key); return row != null && (d.films[row].d ?? "") <= today; };
  for (const c of d.collections) {
    const keys = c.items.map((id) => `films:${id}`);
    const seen = keys.map((k) => {
      const a = s.feedback[k]?.action;
      return isDone(a);
    });
    if (!seen.some(Boolean) || seen.every(Boolean)) continue;
    const next = keys.find((k, i) => !seen[i] && s.feedback[k]?.action !== "never" && isOut(k));
    if (next) out.add(next);
  }
  return out;
}

/**
 * Your profile and lists, ready to score with. The state object is replaced on every change, so one context per
 * (state, catalogue) is shared by every row of a page (a films Home ranks ~10 times: the profile was rebuilt each time).
 */
const ctxCache = new WeakMap<State, WeakMap<DomainData, Ctx>>();
/** Scores that depend only on the context and the title, kept for the next row of the same page. */
const scoreCache = new WeakMap<Ctx, { quick: Float32Array; order: Uint32Array; feat: Map<number, Scored> }>();
function scoresOf(c: Ctx, n: number) {
  let m = scoreCache.get(c);
  if (!m) {
    const quick = new Float32Array(n);
    for (let row = 0; row < n; row++) quick[row] = quickScore(c, row);
    const order = Uint32Array.from({ length: n }, (_, row) => row).sort((a, b) => quick[b] - quick[a]);
    scoreCache.set(c, (m = { quick, order, feat: new Map() }));
  }
  return m;
}
export function context(d: DomainData, s: State, profile?: Profile): Ctx {
  if (!profile) {
    const hit = ctxCache.get(s)?.get(d);
    if (hit) return hit;
  }
  const p = profile ?? buildProfile(d, s);
  const listed = new Set(Object.values(s.lists).filter((l) => l.status !== "done").map((l) => l.key));
  const c = makeCtx(d, p, listed, isFilmData(d) ? sagaNext(d, s) : new Set());
  if (!profile) {
    if (!ctxCache.has(s)) ctxCache.set(s, new WeakMap());
    ctxCache.get(s)!.set(d, c);
  }
  return c;
}

const STRONG = new Set(["Thriller", "Crime", "War", "Science Fiction", "Horror", "Mystery", "Action", "Western", "Documentary",
  "Animation", "History", "Action & Adventure", "Sci-Fi & Fantasy", "War & Politics"]);

/** The genre rules of backend/cinegraph/recsys/filters.py, so catalogues built before a rule change still obey it. */
export function blockReason(f?: Film): string | undefined {
  if (!f) return undefined;
  if (f.blk) return f.blk;
  const g = f.g;
  if (!g) return undefined;
  if (g.includes("Soap")) return "romance";
  if ((g[0] === "Romance" || g[1] === "Romance") && !STRONG.has(g[0])) return "romance";
  if (f.k === "tv" && (g.includes("Kids") || g.includes("Family"))) return "kids";
  return undefined;
}

export function blocked(e: Entity, s: State): boolean {
  if (!s.settings.hideBlocked || !e.film) return false;
  const b = blockReason(e.film);
  return !!b && s.settings.blocked.includes(b);
}

export function scoreOne(d: DomainData, s: State, row: number, ctx?: Ctx): Rec {
  const c = ctx ?? context(d, s);
  const sc = features(c, row);
  const raw = predict(weights(s.learned.ranker[d.name], d.name), sc.x);
  const p = honest(blend(Math.log(raw / (1 - raw)), prior(d, row), c.p.n), c.p.n, d.name);
  return { entity: d.entities[row], p, stars: stars(p), why: explain(sc, c, p), explore: false, scored: sc };
}

export function recommend(d: DomainData, s: State, o: RecOptions = {}): Rec[] {
  const n = o.n ?? 20;
  const c = context(d, s);
  const w = weights(s.learned.ranker[d.name], d.name);
  const memo = scoresOf(c, d.entities.length);
  const allowed = (row: number) => {
    const e = d.entities[row];
    if (!o.includeAnswered && c.p.answered.has(e.key) && !(o.includeListed && c.listed.has(e.key))) return false;
    if (!o.includeListed && c.listed.has(e.key) && c.p.answered.has(e.key)) return false;
    return !blocked(e, s) && (!o.filter || o.filter(e));
  };
  // stage 1: the whole catalogue by cheap score. That order is shared by every row of the page; a search's boosts move titles up it
  const order = o.boost?.size ? boosted(d, memo, o.boost) : memo.order;
  // stage 2: full features + learned ranker on the best 600 allowed (plus a random slice of the rest for exploration)
  const shortlist: number[] = [];
  const most = Math.max(600, 12 * n);
  let at = 0;
  for (; at < order.length && shortlist.length < most; at++) if (allowed(order[at])) shortlist.push(order[at]);
  const extras = new Set<number>();
  for (let tries = 0; tries < 240 && extras.size < 60 && at < order.length; tries++) {
    const row = order[at + Math.floor(Math.random() * (order.length - at))];
    if (!extras.has(row) && allowed(row)) extras.add(row);
  }
  shortlist.push(...extras);
  const scored: { row: number; p: number; sc: Scored }[] = [];
  for (const row of shortlist) {
    const e = d.entities[row];
    let sc = memo.feat.get(row);
    if (!sc) memo.feat.set(row, (sc = features(c, row)));
    let z = 0;
    for (let i = 0; i < sc.x.length; i++) z += w[i] * sc.x[i];
    z += o.boost?.get(e.key) ?? 0;
    scored.push({ row, p: honest(blend(z, prior(d, row), c.p.n), c.p.n, d.name), sc });
  }
  const rank = (x: { row: number; p: number }) => x.p - (o.tired?.get(d.entities[x.row].key) ?? 0);
  scored.sort((a, b) => rank(b) - rank(a));

  const nExplore = Math.round(n * (o.explore ?? 0.12));
  // at most two titles of one saga and two by one director/creator in a list, so nobody floods a row
  const seen = new Map<string, number>();
  const capped = (key: string) => {
    const k = seen.get(key) ?? 0;
    seen.set(key, k + 1);
    return k >= 2;
  };
  const pool = scored.slice(0, Math.max(6 * n, 100)).filter(({ row }) => {
    const f = d.entities[row].film;
    if (!f || o.noCaps) return true;
    if (f.coll && capped(`c:${f.coll}`)) return false;
    const auteur = o.auteurCap === false ? undefined : leads(f)[0] ?? f.cre?.[0];
    return auteur == null || !capped(`p:${auteur}`);
  });
  const picked = mmr(d, pool, n, o.diversity ?? 0.8, rank);
  // your favourite genre keeps two of the first ten places (a ranker trained on few answers drifts to crowd hits)
  const fav = o.genreSlot === false || o.noCaps || o.filter ? undefined : favouriteGenre(d, s);
  if (fav) {
    const has = (row: number) => d.entities[row].film?.g?.includes(fav);
    const inTop = picked.slice(0, 10).filter((x) => has(x.row)).length;
    const taken = new Set(picked.map((x) => x.row));
    const extra = pool.filter((x) => has(x.row) && !taken.has(x.row)).slice(0, Math.max(0, 2 - inTop));
    extra.forEach((x, k) => picked.splice(Math.min(picked.length, 2 + k * 5), 0, x));
    picked.length = Math.min(picked.length, n);
  }
  const pickedRows = new Set(picked.map((x) => x.row));
  const explorePicks = exploreSlots(d, s, scored.slice(n), nExplore, pickedRows);
  picked.length = Math.min(picked.length, n - explorePicks.length); // they take the last places, when there is something to explore

  const out: Rec[] = picked.map((x) => ({
    entity: d.entities[x.row], p: x.p, stars: stars(x.p), why: explain(x.sc, c, x.p), explore: false, scored: x.sc,
  }));
  explorePicks.forEach((x, k) => {
    out.splice(Math.min(out.length, 3 + k * 5), 0, {
      entity: d.entities[x.row], p: x.p, stars: stars(x.p), why: t("Off your usual path. {why}", { why: explain(x.sc, c, x.p) }),
      explore: true, scored: x.sc,
    });
  });
  return out;
}

function boosted(d: DomainData, memo: { quick: Float32Array; order: Uint32Array }, boost: Map<string, number>): Uint32Array {
  const q = Float32Array.from(memo.quick);
  for (const [key, v] of boost) {
    const row = d.index.get(key);
    if (row != null) q[row] += v;
  }
  return Uint32Array.from(memo.order).sort((a, b) => q[b] - q[a]);
}

/** Picks one title at a time, trading its score against how close it is to what's already picked. */
export function mmr<T extends { row: number; p: number }>(d: DomainData, pool: T[], k: number, lambda: number, score: (x: T) => number): T[] {
  if (!d.emb || lambda >= 1) return pool.slice(0, k);
  const chosen: T[] = [];
  // `sim` is the closest pick among the first `met` ones: each title only meets the picks made since it was last looked at
  const rest = pool.map((x) => ({ x, value: lambda * score(x), sim: 0, met: 0 }));
  while (chosen.length < k && rest.length) {
    let bi = 0;
    let bv = -Infinity;
    for (let i = 0; i < Math.min(rest.length, 4 * k); i++) {
      const r = rest[i];
      for (; r.met < chosen.length; r.met++) r.sim = Math.max(r.sim, cos(d, r.x.row, chosen[r.met].row));
      const val = r.value - (1 - lambda) * r.sim;
      if (val > bv) {
        bv = val;
        bi = i;
      }
    }
    chosen.push(rest.splice(bi, 1)[0].x);
  }
  return chosen;
}

/** Thompson sampling over tags: draw a success rate per tag, explore the best-drawn tags. */
function exploreSlots<T extends { row: number; p: number }>(
  d: DomainData, s: State, tail: T[], k: number, taken: Set<number>,
): T[] {
  if (k <= 0) return [];
  const arms = s.learned.arms[d.name] ?? {};
  const byTag = new Map<string, T>();
  for (const x of tail.slice(0, 600)) {
    if (taken.has(x.row)) continue;
    const t = d.entities[x.row].tags[0]?.toLowerCase();
    if (t && !byTag.has(t)) byTag.set(t, x);
  }
  const draws = [...byTag.keys()].map((t) => {
    const [a, b] = arms[t] ?? [1, 1];
    return { t, v: sampleBeta(a, b) };
  });
  draws.sort((a, b) => b.v - a.v);
  return draws.slice(0, k).map((dr) => byTag.get(dr.t)!);
}
