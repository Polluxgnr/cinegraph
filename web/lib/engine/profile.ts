/**
 * Taste profile of one domain, rebuilt from your answers each time it's needed (cheap: answers
 * are few compared with the catalogue). Every answer therefore changes the next ranking.
 */
import { isFilmData, type DomainData, type FilmData, type QMatrix } from "../data";
import { ACTION_VALUE, SNOOZE_MS, type State } from "../store";
import { personIndex } from "../people";
import { KNOBS } from "./knobs";
import { solveSPD } from "./linalg";
import { leads } from "./score";

export interface Anchor {
  row: number;
  key: string;
  w: number; // taste weight in [-1, 1]
  title: string;
  label: string; // "which you loved"
}

export interface Profile {
  domain: string;
  anchors: Anchor[];
  pos: Anchor[];
  neg: Anchor[];
  answered: Set<string>;
  vector: Float32Array | null; // weighted mean embedding
  tagAff: Map<string, number>; // shrunk mean weight per tag
  n: number; // number of informative answers
  // films only
  people?: Map<number, number>;
  followed?: Map<number, 1 | -1>; // people you follow / avoid (person index)
  lang?: Map<string, number>;
  genre?: Map<string, number>;
  kind?: Map<string, number>;
  decade?: Map<number, number>;
  runtimePref?: { mean: number; tolerance: number }; // minutes
  chipPenalty?: Map<string, number>; // "Too long" -> strength
  cfUser?: Float32Array | null;
  cfDislike?: Float32Array | null; // the same, folded in from what you rejected
  session?: { user: Float32Array; strength: number } | null; // what you've been into lately (last answers and clicks)
  sub?: Map<number, number>; // affinity per sub-genre index
}

const LABEL: Record<string, string> = {
  fav: "one of your all-time favourites",
  dropped: "which you dropped",
  asap: "which you can't wait to watch",
  loved: "which you loved",
  liked: "which you liked",
  ok: "which you found ok",
  disliked: "which wasn't your thing",
  watching: "which you're watching",
  want: "on your list",
  maybe: "which you might watch",
  never: "which you said never to",
};

function add<K>(acc: Map<K, number[]>, k: K, w: number) {
  const ws = acc.get(k);
  if (ws) ws.push(w);
  else acc.set(k, [w]);
}

function shrunkMean(acc: Map<string | number, number[]>, prior = 2): Map<string | number, number> {
  const out = new Map<string | number, number>();
  acc.forEach((ws, k) => out.set(k, ws.reduce((a, b) => a + b, 0) / (ws.length + prior)));
  return out;
}

export function buildProfile(d: DomainData, s: State): Profile {
  const anchors: Anchor[] = [];
  const answered = new Set<string>();
  const now = Date.now();
  for (const fb of Object.values(s.feedback)) {
    if (fb.domain !== d.name) continue;
    if (fb.action === "later" && Date.now() - fb.at > SNOOZE_MS) continue; // "not now" has expired
    answered.add(fb.key);
    let w = ACTION_VALUE[fb.action];
    if (fb.action === "fav") w = 1.4; // favourites pull the profile harder than "loved"
    // tastes drift: an answer loses up to half its weight over ~3 years (favourites never fade)
    if (w != null && fb.action !== "fav") w *= 0.5 + 0.5 * Math.exp(-Math.max(0, now - fb.at) / (3 * 3.15e10));
    if (fb.rating != null) w = Math.max(-1, Math.min(1, (fb.rating - 3) / 2));
    const row = d.index.get(fb.key);
    if (w == null || row == null) continue;
    anchors.push({ row, key: fb.key, w, title: d.entities[row].title, label: fb.rating ? `which you rated ${fb.rating}` : LABEL[fb.action] });
  }
  const pos = anchors.filter((a) => a.w > 0.25).sort((a, b) => b.w - a.w);
  const neg = anchors.filter((a) => a.w < -0.25);

  let vector: Float32Array | null = null;
  if (d.emb && anchors.length) {
    const acc = new Float32Array(d.emb.dim);
    let tot = 0;
    for (const a of anchors) {
      const c = a.w > 0 ? a.w : 0.5 * a.w; // dislikes push away, but less strongly
      const v = d.emb.row(a.row);
      for (let j = 0; j < v.length; j++) acc[j] += c * v[j];
      tot += Math.abs(c);
    }
    let n = 0;
    for (let j = 0; j < acc.length; j++) n += acc[j] * acc[j];
    if (tot > 0 && n > 1e-12) {
      n = Math.sqrt(n);
      for (let j = 0; j < acc.length; j++) acc[j] /= n;
      vector = acc;
    }
  }

  const tags = new Map<string, number[]>();
  for (const a of anchors) for (const t of d.entities[a.row].tags.slice(0, 12)) add(tags, t.toLowerCase(), a.w);

  const p: Profile = {
    domain: d.name,
    anchors,
    pos,
    neg,
    answered,
    vector,
    tagAff: shrunkMean(tags) as Map<string, number>,
    n: anchors.length,
  };
  if (isFilmData(d)) Object.assign(p, filmPreferences(d, s, anchors));
  return p;
}

function filmPreferences(d: FilmData, s: State, anchors: Anchor[]) {
  const people = new Map<number, number[]>();
  // people you follow count like two loved titles with them in it (avoid: two disliked)
  const followed = new Map<number, 1 | -1>();
  for (const [name, v] of Object.entries(s.settings.following ?? {})) {
    const idx = personIndex(d, name);
    if (idx == null) continue;
    followed.set(idx, v);
    people.set(idx, [v, v]);
  }
  const lang = new Map<string, number[]>();
  const decade = new Map<number, number[]>();
  const sub = new Map<number, number[]>();
  const genre = new Map<string, number[]>();
  const kind = new Map<string, number[]>();
  const liked: number[] = [];
  for (const a of anchors) {
    const f = d.films[a.row];
    for (const pid of [...leads(f), ...(f.wri ?? []), ...(f.cre ?? []), ...(f.cast ?? []).slice(0, 6), ...(f.mus ?? [])]) {
      add(people, pid, a.w);
    }
    if (f.lang) add(lang, f.lang, a.w);
    // "not for me: not my genre" counts double against the title's genres
    const notGenre = s.feedback[a.key]?.chips?.includes("Not my genre") ? 2 : 1;
    for (const g of f.g ?? []) for (let i = 0; i < notGenre; i++) add(genre, g, a.w);
    add(kind, f.k, a.w);
    for (const g of f.sg ?? []) add(sub, g, a.w);
    if (f.y) add(decade, Math.floor(f.y / 10) * 10, a.w);
    if (a.w > 0.3 && f.rt && f.k === "movie") liked.push(f.rt);
  }
  const chipPenalty = new Map<string, number>();
  for (const fb of Object.values(s.feedback)) {
    if (fb.domain === "films") for (const c of fb.chips ?? []) chipPenalty.set(c, (chipPenalty.get(c) ?? 0) + 1);
  }
  const mean = liked.length ? liked.reduce((x, y) => x + y, 0) / liked.length : 115;
  const sd = liked.length > 2 ? Math.sqrt(liked.reduce((x, y) => x + (y - mean) ** 2, 0) / liked.length) : 30;
  return {
    people: shrunkMean(people, 1) as Map<number, number>,
    followed,
    lang: shrunkMean(lang, 3) as Map<string, number>,
    decade: shrunkMean(decade, 3) as Map<number, number>,
    genre: shrunkMean(genre, 2) as Map<string, number>,
    kind: shrunkMean(kind, 4) as Map<string, number>,
    runtimePref: { mean, tolerance: Math.max(20, sd) },
    chipPenalty,
    sub: shrunkMean(sub, 3) as Map<number, number>,
    cfUser: foldInCF(d, anchors),
    cfDislike: foldInCF(d, anchors.filter((a) => a.w < -0.25).map((a) => ({ ...a, w: -a.w }))),
    session: sessionTaste(d, s),
  };
}

/** What a recent action says about your mood right now, stronger the fresher it is. */
const SESSION = { halfLife: 2 * 864e5, decay: 0.88, size: 14 };
function sessionTaste(d: FilmData, s: State): Profile["session"] {
  const now = Date.now();
  const events: { row: number; v: number; at: number }[] = [];
  for (const h of s.history.slice(-60)) {
    const v = h.domain === "films" ? (h.rating != null ? (h.rating - 3) / 2 : ACTION_VALUE[h.action]) : null;
    const row = d.index.get(h.key);
    if (v != null && row != null && h.at > now - 14 * 864e5) events.push({ row, v, at: h.at });
  }
  for (const [key, x] of Object.entries(s.signals ?? {})) {
    const row = d.index.get(key);
    if (row != null && x.at > now - 14 * 864e5) events.push({ row, v: x.v, at: x.at });
  }
  const recent = events.sort((a, b) => b.at - a.at).slice(0, SESSION.size);
  const weighted = recent.map((e, i) => ({ row: e.row, w: e.v * SESSION.decay ** i * 0.5 ** ((now - e.at) / SESSION.halfLife) }));
  const user = foldInCF(d, weighted);
  if (!user) return null;
  const strength = Math.min(1, weighted.reduce((a, e) => a + Math.max(0, e.w), 0) / 2.5);
  return strength > 0.05 ? { user, strength } : null;
}

/** YᵀY over the titles people really rated: half the matrix, straight from the int8 rows, then mirrored. Once per catalogue. */
const grams = new WeakMap<QMatrix, Float64Array>();
export function gramMatrix(cf: QMatrix, rows: number): Float64Array {
  let G = grams.get(cf);
  if (G) return G;
  const k = cf.dim;
  G = new Float64Array(k * k);
  const { q, scale } = cf;
  for (let i = 0; i < rows; i++) {
    const o = i * k;
    const s2 = scale[i] * scale[i];
    for (let a = 0; a < k; a++) {
      const ya = q[o + a] * s2;
      if (ya === 0) continue;
      for (let b = a, at = a * k; b < k; b++) G[at + b] += ya * q[o + b];
    }
  }
  for (let a = 0; a < k; a++) for (let b = 0; b < a; b++) G[a * k + b] = G[b * k + a];
  grams.set(cf, G);
  return G;
}

/** ALS user vector from your answers: x = (YᵀY + Yᵤᵀ(Cᵤ−I)Yᵤ + λI)⁻¹ Yᵤᵀ Cᵤ p  (Hu, Koren & Volinsky). */
export function foldInCF(d: FilmData, anchors: Pick<Anchor, "row" | "w">[]): Float32Array | null {
  const cf = d.cf;
  if (!cf || !anchors.some((a) => a.w > 0)) return null;
  const k = cf.dim;
  const A = Float64Array.from(gramMatrix(cf, d.cfReal));
  const rhs = new Float64Array(k);
  let used = 0;
  for (const an of anchors) {
    if (an.w <= 0) continue;
    const row = d.cfIndex.get(d.films[an.row].id);
    if (row == null) continue;
    const c = (1 + 8 * an.w) * (row < d.cfReal ? 1 : KNOBS.predictedTrust);
    const y = cf.row(row, false);
    for (let a = 0; a < k; a++) {
      rhs[a] += c * y[a];
      for (let b = 0; b < k; b++) A[a * k + b] += (row < d.cfReal ? c - 1 : c) * y[a] * y[b];
    }
    used++;
  }
  if (!used) return null;
  for (let a = 0; a < k; a++) A[a * k + a] += 0.05;
  return Float32Array.from(solveSPD(A, rhs, k));
}
