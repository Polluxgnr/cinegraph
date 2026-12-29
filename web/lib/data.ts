/**
 * Loads the static catalogue (JSON + int8 matrices) once per session. GitHub Pages serves the
 * files gzipped and the service worker caches them, so repeat visits work offline.
 */
import { tunePrior } from "./engine/score";
import { videoScore } from "./facets";
import { currentLang, type Lang, translate } from "./i18n";
import type { Collection, Entity, Film, Item, Manifest } from "./types";

export const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
export const asset = (p: string) => `${BASE}${p.startsWith("/") ? p : `/${p}`}`;

/** Row-major int8 matrix with one float scale per row (see export_static.quantize). */
export class QMatrix {
  constructor(
    public readonly q: Int8Array,
    public readonly scale: Float32Array,
    public readonly dim: number,
  ) {}
  get rows() {
    return this.scale.length;
  }
  /** Dequantised row as a unit vector (embeddings) or raw (CF factors). */
  row(i: number, normalise = true): Float32Array {
    const out = new Float32Array(this.dim);
    const s = this.scale[i];
    let n = 0;
    for (let j = 0, o = i * this.dim; j < this.dim; j++) {
      const v = this.q[o + j] * s;
      out[j] = v;
      n += v * v;
    }
    if (normalise && n > 0) {
      const inv = 1 / Math.sqrt(n);
      for (let j = 0; j < this.dim; j++) out[j] *= inv;
    }
    return out;
  }
  /** Dot product of row i with a dense vector, without allocating. */
  dot(i: number, v: Float32Array): number {
    let acc = 0;
    for (let j = 0, o = i * this.dim; j < this.dim; j++) acc += this.q[o + j] * v[j];
    return acc * this.scale[i];
  }
  norm(i: number): number {
    let acc = 0;
    for (let j = 0, o = i * this.dim; j < this.dim; j++) acc += this.q[o + j] * this.q[o + j];
    return Math.sqrt(acc) * this.scale[i];
  }
}

/**
 * Catalogue files are fetched as `<file>?v=<built_at>`: the manifest is always read from the network first,
 * so after a new weekly export every file comes from that export (never a cached mix of two versions).
 */
async function versioned(path: string): Promise<string> {
  if (path.endsWith("/manifest.json")) return asset(path);
  const v = await manifest().then((m) => m.built_at).catch(() => "");
  return `${asset(path)}${v ? `?v=${encodeURIComponent(v)}` : ""}`;
}

/**
 * One file of the site. A connection that hangs is given up, and a call that failed on the way is made once more.
 * `patience`: a title's own details should answer in seconds, the catalogue may take a minute on a slow line.
 */
async function get(path: string, patience = 90_000): Promise<Response> {
  const url = await versioned(path);
  const ask = () => fetch(url, { signal: AbortSignal.timeout(patience) });
  return ask().catch(async (e) => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) throw e;
    await new Promise((r) => setTimeout(r, 600));
    return ask();
  });
}
const PIECE = 20_000;

export async function json<T>(path: string, patience?: number): Promise<T> {
  const r = await get(path, patience);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

/** A `.json.gz` file. Whatever sits in between may have unpacked it already: the first two bytes say so. */
export async function jsonGz<T>(path: string): Promise<T> {
  const r = await get(path, PIECE);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  const buf = await r.arrayBuffer();
  const [a, b] = new Uint8Array(buf);
  if (a !== 0x1f || b !== 0x8b) return JSON.parse(new TextDecoder().decode(buf));
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
}

async function bytes(path: string): Promise<ArrayBuffer | null> {
  const r = await get(path);
  if (r.status === 404) return null; // this area has none
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.arrayBuffer();
}

async function qmatrix(prefix: string): Promise<QMatrix | null> {
  const [q, s] = await Promise.all([bytes(`${prefix}.i8`), bytes(`${prefix}.scale.f32`)]);
  if (!q || !s) return null;
  const scale = new Float32Array(s);
  const qa = new Int8Array(q);
  return new QMatrix(qa, scale, qa.length / scale.length);
}

export interface DomainData {
  name: string;
  label: string;
  entities: Entity[];
  index: Map<string, number>; // entity key -> row
  emb: QMatrix | null;
  norms: Float32Array; // row norms for cosine
}

export interface FilmData extends DomainData {
  films: Film[];
  people: string[];
  collections: Collection[];
  collectionOf: Map<string, Collection>;
  cf: QMatrix | null;
  cfIndex: Map<number, number>; // film id -> cf row
  /** rows from here on are factors *predicted* from content (series, recent films): no MovieLens ratings behind them */
  cfReal: number;
  subgenres: SubGenre[];
  /** vectors of titles that joined (lib/wide.ts) before the catalogue's own were there */
  waiting?: (string | undefined)[];
}

export interface SubGenre { id: string; family: string; label: string }

export function norms(m: QMatrix | null): Float32Array {
  if (!m) return new Float32Array(0);
  const out = new Float32Array(m.rows);
  for (let i = 0; i < m.rows; i++) out[i] = m.norm(i) || 1;
  return out;
}

const TMDB = "https://image.tmdb.org/t/p/";

/** Format 3 stores poster paths and link ids; rebuild the URLs once, at load time. */
export function expandFilm(f: Film): Film {
  if (f.img?.startsWith("/")) f.img = `${TMDB}w342${f.img}`;
  if (f.bd?.startsWith("/")) f.bd = `${TMDB}w780${f.bd}`;
  if (f.x && !f.links) f.links = filmLinks(f);
  return f;
}

export function filmLinks(f: Film): Record<string, string> {
  const x = f.x ?? {};
  const tv = f.k === "tv";
  const out: Record<string, string> = {};
  if (x.tm) out.tmdb = `https://www.themoviedb.org/${tv ? "tv" : "movie"}/${x.tm}`;
  if (x.im) out.imdb = `https://www.imdb.com/title/${x.im}/`;
  if (x.wd) out.wikidata = `https://www.wikidata.org/wiki/${x.wd}`;
  if (x.ac) out.allocine = tv ? `https://www.allocine.fr/series/ficheserie_gen_cserie=${x.ac}.html` : `https://www.allocine.fr/film/fichefilm_gen_cfilm=${x.ac}.html`;
  if (x.sc) out.senscritique = `https://www.senscritique.com/${tv ? "serie" : "film"}/-/${x.sc}`;
  if (x.lb) out.letterboxd = `https://letterboxd.com/film/${x.lb}/`;
  else if (!tv && x.tm) out.letterboxd = `https://letterboxd.com/tmdb/${x.tm}/`;
  if (x.wp) out.wikipedia = `https://${x.wp.slice(0, 2)}.wikipedia.org/wiki/${x.wp.slice(3)}`;
  if (x.tm) out.justwatch = `https://www.themoviedb.org/${tv ? "tv" : "movie"}/${x.tm}/watch?locale=FR`;
  return out;
}

/** Builds the links again from every id known so far: ids come in two files (extras, details), in either order. */
function relink(f: Film) {
  if (f.x) f.links = filmLinks(f);
  if (f.jw && f.links) f.links.justwatch = f.jw;
}

/** The extras file, merged into the films; what a title's details already brought is kept. */
export function mergeExtras(films: Film[], cols: Record<string, unknown[]>) {
  for (const [k, vs] of Object.entries(cols)) {
    vs.forEach((v, i) => {
      if (v == null) return;
      const f = films[i] as unknown as Record<string, unknown>;
      f[k] = k === "x" ? { ...(v as object), ...(f.x as object | undefined) } : v;
    });
  }
  for (const f of films) {
    expandFilm(f);
    relink(f);
  }
}

const detailShards = new Map<number, Promise<Record<string, Partial<Film>>>>();

/** Synopsis, full keywords & cast, rent/buy offers, nominations: fetched with the film's shard, merged in place. */
export async function filmDetails(f: Film): Promise<Film> {
  if (f.full) return f;
  const m = await manifest();
  const shards = m.domains.films?.detail_shards;
  if (!shards) {
    f.full = true; // older catalogues carry everything inline
    return f;
  }
  const n = f.id % shards;
  if (!detailShards.has(n)) detailShards.set(n, json<Record<string, Partial<Film>>>(`/data/films/details/${n}.json`, PIECE));
  let d: Partial<Film>;
  try {
    d = (await detailShards.get(n)!)[String(f.id)] ?? {};
  } catch {
    detailShards.delete(n); // the page shows what it has; the next opening asks again
    return f;
  }
  Object.assign(f, d, { full: true });
  // link ids that only the title page needs (IMDb, AlloCiné, Letterboxd…) arrive with the details
  const xl = (d as { xl?: Film["x"] }).xl;
  if (xl) f.x = { ...f.x, ...xl };
  relink(f);
  return f;
}

/** One film as a card. `lang` is passed in when building thousands of them. */
export function filmEntity(f: Film, lang: Lang = currentLang()): Entity {
  const genres = f.g?.length ? ` · ${translate(lang, f.g[0])}${f.g[1] ? ` / ${translate(lang, f.g[1])}` : ""}` : "";
  return {
    key: `films:${f.id}`,
    domain: "films",
    title: lang === "fr" && f.tf ? f.tf : f.t, // French title when the interface is French
    subtitle: `${translate(lang, f.k === "tv" ? "Series" : "Film")}${f.y ? ` · ${f.y}` : ""}${genres}`,
    image: f.img,
    date: f.d ?? (f.y ? `${f.y}-01-01` : undefined),
    pop: Math.log1p(f.vc ?? 0) + Math.log1p(f.pop ?? 0),
    tags: (f.g ?? []).concat((f.kw ?? []).slice(0, 10)),
    film: f,
  };
}

export function itemEntity(domain: string, it: Item): Entity {
  return {
    key: it.id.includes(":") ? it.id : `${domain}:${it.id}`,
    domain,
    // places carry their French name (London -> Londres) for the French interface
    title: currentLang() === "fr" && typeof it.meta?.fr === "string" ? it.meta.fr : it.title,
    subtitle: it.subtitle ?? "",
    image: it.image,
    date: it.date,
    pop: Math.log1p(it.pop ?? 0),
    // a video's channel is a taste signal of its own ("you watch a lot of ARTE")
    tags: domain === "youtube" && it.subtitle ? [...(it.tags ?? []), it.subtitle.toLowerCase()] : it.tags ?? [],
    item: it,
  };
}

const cache = new Map<string, Promise<DomainData | FilmData>>();
let manifestP: Promise<Manifest> | null = null;

export function manifest(): Promise<Manifest> {
  manifestP ??= json<Manifest>("/data/manifest.json").then((m) => {
    tunePrior(m.eval); // evidence-based starting weights for the ranker
    return m;
  }).catch((e) => {
    manifestP = null; // retry next time (offline, deploy in progress)
    throw e;
  });
  return manifestP;
}

/** The film catalogue stored by column ({n, cols: {t: [...], y: [...]}}) back to one object per film. */
export function fromColumns(c: { n: number; cols: Record<string, unknown[]> }): Film[] {
  const cols = Object.entries(c.cols);
  return Array.from({ length: c.n }, (_, i) => {
    const f: Record<string, unknown> = {};
    for (const [k, vs] of cols) if (vs[i] != null) f[k] = vs[i];
    return f as unknown as Film;
  });
}

type Cols = { n: number; cols: Record<string, unknown[] | { d: string[]; i: (number[] | null)[] }> };

/** A core-file column of word lists comes as {d: words, i: indexes per row}: back to the words. */
export function decodeCols(c: Cols): { n: number; cols: Record<string, unknown[]> } {
  const cols: Record<string, unknown[]> = {};
  for (const [k, v] of Object.entries(c.cols)) cols[k] = Array.isArray(v) ? v : v.i.map((ix) => (ix ? ix.map((j) => v.d[j]) : null));
  return { n: c.n, cols };
}

/* Backdrops, trailers and external ids arrive after the first screen: pages showing them listen to this. */
let extrasVersion = 0;
const extrasListeners = new Set<() => void>();
export const filmExtras = {
  version: () => extrasVersion,
  subscribe: (fn: () => void) => {
    extrasListeners.add(fn);
    return () => extrasListeners.delete(fn);
  },
};
async function loadExtras(films: Film[]) {
  try {
    const x = await json<{ n: number; cols: Record<string, unknown[]> }>("/data/films/catalog.extra.json");
    if (x.n !== films.length) return; // a different export: the next load gets them whole
    mergeExtras(films, x.cols);
  } catch {
    window.addEventListener("online", () => void loadExtras(films), { once: true });
    return; // meanwhile the pages use posters and search links
  }
  extrasVersion++;
  extrasListeners.forEach((fn) => fn());
}

/** Collaborative factors of every title: the first `real` come from ratings, the others are predicted. */
async function loadTaste(): Promise<{ cf: QMatrix | null; ids: number[]; real: number }> {
  const cf = await qmatrix("/data/films/taste");
  return cf ? { cf, ...(await json<{ ids: number[]; real: number }>("/data/films/taste.json")) } : { cf, ids: [], real: 0 };
}

/** A load that failed (network blip) is forgotten, so the next page tries again instead of replaying the error. */
function retriable(name: string): Promise<DomainData> {
  const p = cache.get(name)!;
  p.catch(() => cache.get(name) === p && cache.delete(name));
  return p;
}

interface Vectors { emb: QMatrix | null; taste: Awaited<ReturnType<typeof loadTaste>> }
async function loadVectors(): Promise<Vectors> {
  const [emb, taste] = await Promise.all([qmatrix("/data/films/emb"), loadTaste()]);
  return { emb, taste };
}

/** A catalogue's vectors with those of the titles that joined it at the end (base64; none yet: neutral). */
export function growVectors(emb: QMatrix, known: Float32Array, add: (string | undefined)[]): { emb: QMatrix; norms: Float32Array } {
  if (!add.length) return { emb, norms: known };
  const { dim, rows } = emb;
  const q = new Int8Array((rows + add.length) * dim);
  const scale = new Float32Array(rows + add.length);
  q.set(emb.q);
  scale.set(emb.scale);
  add.forEach((e, i) => {
    const v = e ? Uint8Array.from(atob(e), (c) => c.charCodeAt(0)) : null;
    if (v?.length === dim) q.set(new Int8Array(v.buffer), (rows + i) * dim);
    scale[rows + i] = v?.length === dim ? 1 : 1e-6; // no vector yet: its people and genres still count
  });
  const all = new Float32Array(rows + add.length);
  all.set(known);
  all.set(norms(new QMatrix(q.subarray(rows * dim), scale.subarray(rows), dim)), rows);
  return { emb: new QMatrix(q, scale, dim), norms: all };
}

export function withVectors(d: FilmData, { emb, taste }: Vectors): FilmData {
  return {
    ...d,
    ...(emb ? growVectors(emb, norms(emb), d.waiting ?? []) : {}),
    waiting: undefined,
    cf: taste.cf,
    cfIndex: new Map(taste.ids.map((id, i) => [id, i])),
    cfReal: taste.real,
  };
}

/**
 * The film catalogue. The first visit doesn't wait for the vectors (half of the download): titles, people and genres
 * are enough for a first screen, and the rest joins a few seconds later (`filmsUpdates`). `wholeFilms` waits for it.
 */
let joining: Promise<unknown> | null = null;
export async function wholeFilms(): Promise<FilmData> {
  await loadFilms();
  await joining;
  return loadFilms();
}

export function loadFilms(): Promise<FilmData> {
  if (!cache.has("films")) {
    cache.set(
      "films",
      (async () => {
        const late = loadVectors();
        const [films, people, collections, subgenres] = await Promise.all([
          json<Cols>("/data/films/catalog.core.json").then((core) => fromColumns(decodeCols(core))),
          json<string[]>("/data/films/people.json"),
          json<Collection[]>("/data/films/collections.json"),
          json<SubGenre[]>("/data/films/subgenres.json").catch(() => [] as SubGenre[]),
        ]);
        films.forEach(expandFilm);
        setTimeout(() => void loadExtras(films), 0); // after the first screen's own work
        const lang = currentLang();
        const entities = films.map((f) => filmEntity(f, lang));
        const collectionOf = new Map(collections.map((c) => [c.key, c]));
        const first: FilmData = {
          name: "films",
          label: "Films & series",
          entities,
          index: new Map(entities.map((e, i) => [e.key, i])),
          emb: null,
          norms: norms(null),
          films,
          people,
          collections,
          collectionOf,
          cf: null,
          cfIndex: new Map(),
          cfReal: 0,
          subgenres,
        };
        // on a repeat visit they are already here, read from the cache: one catalogue, complete at once
        const here = await Promise.race([late.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 40))]);
        if (here) return withVectors(first, here);
        const join = (v: Vectors) => updateFilms((d) => withVectors(d, v));
        joining = late.then(join).catch(() => {
          // the picks work without them; they are asked for again once back online
          window.addEventListener("online", () => { joining = loadVectors().then(join).catch(() => undefined); }, { once: true });
        });
        return first;
      })(),
    );
  }
  return retriable("films") as Promise<FilmData>;
}

/* Titles fetched one by one from the wide catalogue (lib/wide.ts) join the loaded films: pages listen to this. */
let filmsVersion = 0;
const filmsListeners = new Set<() => void>();
export const filmsUpdates = {
  version: () => filmsVersion,
  subscribe: (fn: () => void) => {
    filmsListeners.add(fn);
    return () => filmsListeners.delete(fn);
  },
};
export async function updateFilms(change: (d: FilmData) => FilmData): Promise<FilmData> {
  const next = loadFilms().then(change);
  cache.set("films", next);
  const d = await retriable("films") as FilmData;
  filmsVersion++;
  filmsListeners.forEach((fn) => fn());
  return d;
}

export function loadDomain(name: string): Promise<DomainData> {
  if (name === "films") return loadFilms();
  if (!cache.has(name)) {
    cache.set(
      name,
      (async () => {
        const m = await manifest();
        const [items, emb] = await Promise.all([json<Item[]>(`/data/${name}/items.json`), qmatrix(`/data/${name}/emb`)]);
        const entities = items.map((it) => itemEntity(name, it));
        if (name === "youtube") {
          // viewer score /10 (likes per view against the other videos), shown on cards and used to sort
          for (const e of entities) {
            const sc = videoScore(e, entities);
            if (sc != null && e.item) e.item.meta = { ...e.item.meta, score: sc };
          }
        }
        return {
          name,
          label: m.domains[name]?.label ?? name,
          entities,
          index: new Map(entities.map((e, i) => [e.key, i])),
          emb,
          norms: norms(emb),
        };
      })(),
    );
  }
  return retriable(name);
}

/** A side list published next to a space's catalogue (music/releases.json, brands/pieces.json...). */
export function loadExtra<T>(domain: string, name: string): Promise<T[]> {
  return json<T[]>(`/data/${domain}/${name}.json`).catch(() => [] as T[]);
}

export function isFilmData(d: DomainData): d is FilmData {
  return d.name === "films";
}
