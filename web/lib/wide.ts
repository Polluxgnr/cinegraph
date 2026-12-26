/**
 * The wide catalogue: nearly every film and series on TMDB (backend/cinegraph/export_wide.py). Too big to download, so
 * each title is fetched when it is needed: found by search, on a person's page, or because you answered or listed it.
 * Once loaded it is a film like any other, with its match score.
 */
import { type FilmData, expandFilm, filmEntity, jsonGz, manifest, norms, QMatrix, updateFilms } from "./data";
import type { State } from "./store";
import type { Collection, Entity, Film } from "./types";

/** [id, series?, title, French title, year, votes, poster, original title] */
export type WideRow = [number, 0 | 1, string, string | 0, number, number, string | 0, (string | 0)?];
/** ...and [jobs ("" for an actor), TMDB id] on a person's page */
export type FilmoRow = [...Required<WideRow>, string, number];

const info = () => manifest().then((m) => m.domains.films).catch(() => undefined);

// ------------------------------------------------------------------ search
/** The same cut as export_wide.words: lower case, no accents, small words left out unless there is nothing else. */
const SMALL = new Set("the a an of and in on to le la les l de du des d un une et en au aux el los las der die das il lo".split(" "));
export function wideWords(q: string): string[] {
  const all = q.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae").match(/[a-z0-9]+/g) ?? [];
  const big = all.filter((w) => !SMALL.has(w));
  return [...new Set(big.length ? big : all)];
}

const files = new Map<string, Promise<WideRow[]>>();
function searchFile(prefix: string): Promise<WideRow[]> {
  if (!files.has(prefix)) {
    files.set(prefix, jsonGz<WideRow[]>(`/data/films/search/s_${prefix}.json.gz`).catch((e) => {
      if (!/HTTP 404/.test(String(e))) files.delete(prefix); // offline: ask again; 404: no title starts like that
      return [];
    }));
  }
  return files.get(prefix)!;
}

/** Titles with every word (the start of a word is enough), the exact title first, then the best known. */
export function rankRows(rows: WideRow[], q: string, limit: number): WideRow[] {
  const words = wideWords(q);
  const whole = words.join(" ");
  const hits: [WideRow, number][] = [];
  const seen = new Set<number>();
  for (const r of rows) {
    if (seen.has(r[0])) continue;
    let best = 0;
    for (const name of [r[2], r[3], r[7]]) {
      if (!name) continue;
      const tokens = wideWords(name);
      if (words.every((w) => tokens.some((t) => t.startsWith(w)))) best = Math.max(best, tokens.join(" ") === whole ? 2 : 1);
    }
    if (best) {
      seen.add(r[0]);
      hits.push([r, best]);
    }
  }
  return hits.sort((a, b) => b[1] - a[1] || b[0][5] - a[0][5]).slice(0, limit).map(([r]) => r);
}

export async function searchWide(q: string, limit = 24): Promise<WideRow[]> {
  const words = wideWords(q);
  if (words.join("").length < 2 || !(await info())?.wide_shards) return [];
  const longest = words.reduce((a, b) => (b.length > a.length ? b : a)); // the most telling word: the smallest file
  return rankRows(await searchFile(longest.slice(0, 3)), q, limit);
}

/** The one title of that exact name, the best known if several (a viewing history gives nothing else). */
export async function findWide(title: string, series: boolean, year?: number): Promise<string | undefined> {
  const want = wideWords(title).join(" ");
  const same = (await searchWide(title, 50)).filter((r) => [r[2], r[3], r[7]].some((n) => n && wideWords(n).join(" ") === want) && (!year || Math.abs(r[4] - year) <= 1));
  const hit = same.find((r) => !!r[1] === series) ?? same[0];
  return hit && `films:${hit[0]}`;
}

/** Enough of a title for its poster and its link; the rest comes when it is opened or ticked. */
export function rowEntity(r: WideRow): Entity {
  return filmEntity(expandFilm({ id: r[0], k: r[1] ? "tv" : "movie", t: r[2], tf: r[3] || undefined, ot: r[7] || undefined, y: r[4] || undefined, vc: r[5], img: r[6] || undefined }));
}

export async function filmography(person: number): Promise<FilmoRow[]> {
  const n = (await info())?.filmo_shards;
  if (!n) return [];
  return (await jsonGz<Record<string, FilmoRow[]>>(`/data/films/filmo/${person % n}.json.gz`).catch(() => ({} as Record<string, FilmoRow[]>)))[String(person)] ?? [];
}

// ------------------------------------------------------------------ whole titles
type WideFilm = Omit<Film, "cast"> & { cast?: NonNullable<Film["credits"]>["cast"]; crew?: NonNullable<Film["credits"]>["crew"]; pi?: Record<string, number>; e?: string };

export function toFilm(w: WideFilm): Film {
  const { cast = [], crew = [], pi = {}, ...f } = w;
  delete f.e; // its vector goes with the catalogue's
  const known = (people: typeof crew) => {
    const ids = people.map((c) => pi[c[0]]).filter((i) => i != null);
    return ids.length ? ids : undefined;
  };
  const by = (job: string) => known(crew.filter((c) => c[2].split(", ").includes(job)));
  return expandFilm({ ...f, cast: known(cast), dir: by("Director"), cre: by("Creator"), wri: by("Writer"), mus: by("Music"), credits: { cast, crew }, full: true });
}

/** The catalogue with these titles at the end. The one given is left as it was: what was computed from it stays true. */
export function withWide(d: FilmData, add: WideFilm[]): FilmData {
  const fresh = add.filter((w) => !d.index.has(`films:${w.id}`));
  if (!fresh.length) return d;
  const films = fresh.map(toFilm);
  const entities = [...d.entities, ...films.map((f) => filmEntity(f))];
  let emb = d.emb;
  if (emb) {
    const { dim } = emb;
    const q = new Int8Array((emb.rows + fresh.length) * dim);
    const scale = new Float32Array(emb.rows + fresh.length);
    q.set(emb.q);
    scale.set(emb.scale);
    fresh.forEach((w, i) => {
      const v = w.e ? Uint8Array.from(atob(w.e), (c) => c.charCodeAt(0)) : null;
      const row = d.emb!.rows + i;
      if (v?.length === dim) q.set(new Int8Array(v.buffer), row * dim);
      scale[row] = v?.length === dim ? 1 : 1e-6; // no vector yet: neutral, its people and genres still count
    });
    emb = new QMatrix(q, scale, dim);
    const all = new Float32Array(emb.rows);
    all.set(d.norms);
    all.set(norms(new QMatrix(q.subarray(d.emb!.rows * dim), scale.subarray(d.emb!.rows), dim)), d.emb!.rows);
    d = { ...d, norms: all };
  }
  // a saga's lesser-known entry takes its place among the others
  const allFilms = [...d.films, ...films];
  const year = new Map(allFilms.map((f) => [f.id, f.d ?? String(f.y ?? 9999)]));
  const grown = new Map<string, Collection>();
  for (const f of films) {
    const c = f.coll ? grown.get(f.coll) ?? d.collectionOf.get(f.coll) : undefined;
    if (c) grown.set(c.key, { ...c, items: [...c.items, f.id].sort((a, b) => (year.get(a) ?? "9").localeCompare(year.get(b) ?? "9")) });
  }
  const collections = grown.size ? d.collections.map((c) => grown.get(c.key) ?? c) : d.collections;
  return { ...d, films: allFilms, entities, index: new Map(entities.map((e, i) => [e.key, i])), emb, collections, collectionOf: grown.size ? new Map(collections.map((c) => [c.key, c])) : d.collectionOf };
}

const shards = new Map<number, Promise<Record<string, WideFilm>>>();
const asked = new Map<string, Promise<unknown>>();

/** What you answered or listed. A title of yours beyond the main catalogue is loaded with it. */
export const mine = (s: Pick<State, "feedback" | "lists">): string[] => [...new Set([
  ...Object.values(s.feedback).filter((f) => f.domain === "films" && f.action !== "unknown"),
  ...Object.values(s.lists).filter((l) => l.domain === "films")].map((x) => x.key))];

/** Loads these titles into the catalogue; the ones already there, or known nowhere, are left alone. */
export async function ensureWide(keys: string[]): Promise<void> {
  const todo = keys.filter((k) => k.startsWith("films:") && !asked.has(k));
  if (todo.length) {
    const load = (async () => {
      const n = (await info())?.wide_shards;
      if (!n) return;
      const ids = todo.map((k) => Number(k.slice(6))).filter(Number.isFinite);
      const found = await Promise.all(ids.map(async (id) => {
        const s = id % n;
        if (!shards.has(s)) shards.set(s, jsonGz<Record<string, WideFilm>>(`/data/films/wide/${s}.json.gz`));
        try {
          return (await shards.get(s)!)[String(id)];
        } catch {
          shards.delete(s); // offline: may be asked again
          asked.delete(`films:${id}`);
          return undefined;
        }
      }));
      const add = found.filter((w): w is WideFilm => !!w);
      if (add.length) await updateFilms((d) => withWide(d, add));
    })();
    todo.forEach((k) => asked.set(k, load));
  }
  await Promise.all(keys.map((k) => asked.get(k)));
}
