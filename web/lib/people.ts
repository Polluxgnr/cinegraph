/**
 * People (actors, directors, writers, composers): photo and ids from the weekly build (films/people/N.json,
 * sharded), biography and full career live from Wikidata + Wikipedia (open data, no key, nothing scraped).
 */
import { type FilmData, json, manifest } from "./data";
import { currentLang } from "./i18n";
import { ACTION_VALUE, type Feedback } from "./store";
import type { Film } from "./types";
import { sparql } from "./wikidata";

export interface PersonMeta { tm?: number; img?: string; wd?: string; name?: string }

const shards = new Map<number, Promise<Record<string, [number | null, string | null, string | null, string?]>>>();

export async function personMeta(idx: number): Promise<PersonMeta> {
  const n = idx % ((await manifest().catch(() => null))?.domains.films?.people_shards ?? 64);
  if (!shards.has(n)) shards.set(n, json<Record<string, [number | null, string | null, string | null, string?]>>(`/data/films/people/${n}.json`, 20_000));
  const all = await shards.get(n)!.catch(() => {
    shards.delete(n); // asked again next time
    return {} as Record<string, [number | null, string | null, string | null, string?]>;
  });
  const m = all[String(idx)];
  return m ? { tm: m[0] ?? undefined, img: m[1] ?? undefined, wd: m[2] ?? undefined, name: m[3] } : {};
}

export const photoUrl = (img?: string, size: "w185" | "h632" = "w185") =>
  !img ? undefined : img.startsWith("http") ? img : `https://image.tmdb.org/t/p/${size}${img}`;

export type Role = "Director" | "Creator" | "Writer" | "Actor" | "Music";

type Career = { row: number; roles: Role[] }[];
const careers = new WeakMap<FilmData, Map<number, Career>>();
const JOBS: [keyof Pick<FilmData["films"][number], "dir" | "cre" | "wri" | "cast" | "mus">, Role][] =
  [["dir", "Director"], ["cre", "Creator"], ["wri", "Writer"], ["cast", "Actor"], ["mus", "Music"]];
/** Every title of the catalogue these people worked on, with their role(s): one pass over the catalogue for all of them. */
export function careersOf(d: FilmData, ids: number[]): Map<number, Career> {
  let known = careers.get(d);
  if (!known) careers.set(d, (known = new Map()));
  const wanted = new Map<number, Career>();
  for (const i of ids) if (!known.has(i)) wanted.set(i, []);
  if (wanted.size) {
    d.films.forEach((f, row) => {
      for (const [field, role] of JOBS) {
        const who = f[field];
        if (who) for (const i of who) {
          const career = wanted.get(i);
          if (!career) continue;
          const last = career[career.length - 1];
          if (last?.row !== row) career.push({ row, roles: [role] });
          else if (!last.roles.includes(role)) last.roles.push(role);
        }
      }
    });
    for (const [i, career] of wanted) known.set(i, career);
  }
  return known;
}
export const careerInCatalog = (d: FilmData, idx: number): Career => careersOf(d, [idx]).get(idx)!;

/** A person's name: the catalogue's list holds people on cards; deeper cast names come with their shard. */
export const personName = (d: FilmData, idx: number, meta?: PersonMeta) => d.people[idx] ?? meta?.name ?? "";

/** Name -> person index, built once per catalogue (157k names). */
const byName = new WeakMap<FilmData, Map<string, number>>();
export function personIndex(d: FilmData, name: string): number | undefined {
  if (!byName.has(d)) byName.set(d, new Map(d.people.map((n, i) => [n.toLowerCase(), i])));
  return byName.get(d)!.get(name.toLowerCase());
}

/** Lower case, no accents, no punctuation: "Cuarón" -> "cuaron", "Joon-ho" -> "joon ho". */
export const foldName = (s: string) => (/^[A-Za-z ]*$/.test(s) ? s.toLowerCase().trim() : unaccented(s));
const unaccented = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/ø/g, "o").replace(/ł/g, "l").replace(/ß/g, "ss").replace(/æ/g, "ae").replace(/œ/g, "oe").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Letters to change, add, drop or swap to go from one word to the other; stops counting above `max`. */
export function typos(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > max) return max + 1;
    before = prev;
    prev = row;
  }
  return prev[b.length];
}

/** Folded names of the people who have titles here, one per line, with and without their spaces: looking for letters in one
 *  long text is far quicker than in 150,000 short ones. */
interface PeopleIndex { who: number[]; names: string[]; weight: Float32Array; text: string; starts: Int32Array; glued: string; gluedStarts: Int32Array; words?: Map<string, { who: number[]; letters: number }> }
/** Which letters a word holds, one bit each: two words a typo apart differ by two letters at most. */
const letters = (w: string) => {
  let m = 0;
  for (let i = 0; i < w.length; i++) m |= 1 << (w.charCodeAt(i) & 31);
  return m;
};
function bits(n: number): number {
  let c = 0;
  for (; n; n &= n - 1) c++;
  return c;
}
const peopleIndex = new WeakMap<FilmData, { made?: PeopleIndex; steps: Generator<void, PeopleIndex> }>();
/** How much of the catalogue rests on each person (who made well-known titles comes before who appears in many), then the
 *  names; it stops every so often so the page can breathe. */
function* readPeople(d: FilmData): Generator<void, PeopleIndex> {
  const weight = new Float32Array(d.people.length);
  for (let row = 0; row < d.films.length; row++) {
    if (row % 2000 === 1999) yield;
    const f = d.films[row];
    const known = Math.log10(1 + (f.vc ?? 0)) ** 2; // one film everybody saw outweighs ten nobody did
    const add = (ids: number[] | undefined, w: number) => ids?.forEach((i) => { weight[i] += w * known; });
    add(f.dir, 3);
    add(f.cre, 3);
    add(f.wri, 1.5);
    add(f.mus, 1);
    f.cast?.forEach((i, k) => { weight[i] += (k < 3 ? 1.5 : 0.7) * known; });
  }
  const who: number[] = [];
  const names: string[] = [];
  for (let i = 0; i < d.people.length; i++) {
    if (i % 4000 === 3999) yield;
    if (!weight[i]) continue;
    who.push(i);
    names.push(foldName(d.people[i]));
  }
  yield;
  const lines = (all: string[]) => {
    const starts = new Int32Array(all.length);
    let at = 0;
    all.forEach((n, k) => { starts[k] = at; at += n.length + 1; });
    return [all.join("\n"), starts] as const;
  };
  const [text, starts] = lines(names);
  yield;
  const [glued, gluedStarts] = lines(names.map((n) => n.replaceAll(" ", "")));
  return { who, names, weight, text, starts, glued, gluedStarts };
}
/** One more step of reading the names; the index once it is whole. */
function peopleStep(d: FilmData): PeopleIndex | undefined {
  let p = peopleIndex.get(d);
  if (!p) peopleIndex.set(d, (p = { steps: readPeople(d) }));
  if (!p.made) {
    const s = p.steps.next();
    if (s.done) p.made = s.value;
  }
  return p.made;
}
function indexOf(d: FilmData): PeopleIndex {
  let ix: PeopleIndex | undefined;
  while (!ix) ix = peopleStep(d);
  return ix;
}
/** Reads the names in small slices while nothing else happens. */
export const warmPeople = (d: FilmData): boolean => !peopleStep(d);
/** Calls back once the names are read: at once most of the time, in slices when someone types before. */
export function whenPeopleRead(d: FilmData, then: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const slice = () => {
    const until = performance.now() + 30;
    while (performance.now() < until) if (peopleStep(d)) return then();
    timer = setTimeout(slice, 0);
  };
  timer = setTimeout(slice, 0);
  return () => clearTimeout(timer);
}

/** Lines of this text holding the letters, by their number. */
function linesWith(text: string, starts: Int32Array, letters: string): number[] {
  const out: number[] = [];
  let line = 0;
  for (let at = text.indexOf(letters); at >= 0; ) {
    let hi = starts.length - 1;
    while (line < hi) { // the last line starting at or before `at`
      const mid = (line + hi + 1) >> 1;
      if (starts[mid] <= at) line = mid;
      else hi = mid - 1;
    }
    out.push(line);
    if (line + 1 >= starts.length) break;
    at = text.indexOf(letters, starts[line + 1]);
  }
  return out;
}

/** Every different word of the names -> who has it: a misspelt word is compared once with each, not once per person. */
function wordsOf(ix: PeopleIndex): NonNullable<PeopleIndex["words"]> {
  if (!ix.words) {
    ix.words = new Map();
    ix.names.forEach((n, k) => {
      const i = ix.who[k];
      for (const w of n.split(" ")) {
        const l = ix.words!.get(w);
        if (l) l.who.push(i);
        else ix.words!.set(w, { who: [i], letters: letters(w) });
      }
    });
  }
  return ix.words;
}

/**
 * People matching what you remember of a name: the first name alone, the last name alone, any order, without the
 * accents, with a typo, or with one word wrong. Whole words first, then the best-known people.
 */
export function searchPeople(d: FilmData, q: string, limit = 12): number[] {
  const words = foldName(q).split(" ").filter(Boolean);
  const joined = words.join("");
  if (joined.length < 2) return [];
  const ix = indexOf(d);
  const { names, weight, who } = ix;
  const ranked = (score: Map<number, number>) => [...score].map(([i, s]): [number, number] => [i, s * 2 + Math.log2(1 + weight[i])]).sort((x, y) => y[1] - x[1]);
  const exact = (w: string, name: string) => {
    if (!name.includes(w)) return 0; // most names stop here
    let s = 0;
    for (const t of name.split(" ")) s = Math.max(s, t === w ? 3 : t.startsWith(w) ? 2 : w.length > 2 && t.includes(w) ? 0.5 : 0);
    return s;
  };
  /** Everyone with a word like this one: the word itself, its start, or a typo away. */
  const close = (w: string, allowed: number) => {
    const out = new Map<number, number>();
    const mine = letters(w);
    for (const [t, { who: these, letters: theirs }] of wordsOf(ix)) {
      const near = allowed && Math.abs(t.length - w.length) <= allowed && bits(mine ^ theirs) <= 2 * allowed;
      const s = exact(w, t) || (near && typos(w, t, allowed) <= allowed ? 1 : 0);
      if (s) for (const i of these) out.set(i, Math.max(s, out.get(i) ?? 0));
    }
    return out;
  };
  const found = new Map<number, number>();
  const longest = [...words].sort((x, y) => y.length - x.length)[0];
  for (const k of linesWith(ix.text, ix.starts, longest)) {
    const each = words.map((w) => exact(w, names[k]));
    if (each.every(Boolean)) found.set(who[k], each.reduce((x, y) => x + y, 0) / words.length);
  }
  // "deltoro" and "joonho" are typed as one word, "bong joonho" as two
  if (joined.length >= 5) for (const k of linesWith(ix.glued, ix.gluedStarts, joined)) if (!found.has(who[k])) found.set(who[k], 1.5);
  let hits = ranked(found);
  if (!hits.length) {
    const each = words.map((w) => close(w, w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0));
    hits = ranked(new Map([...each[0]].filter(([i]) => each.every((m) => m.has(i))).map(([i]) => [i, each.reduce((sum, m) => sum + m.get(i)!, 0) / words.length])));
  }
  // "Steve Spielberg": the most telling word alone still finds him
  if (!hits.length && words.length > 1) {
    const main = [...words].sort((x, y) => y.length - x.length)[0];
    // one typo at most here: with the other words ignored, "collants noirs" would bring every Collins
    if (main.length >= 4) hits = ranked(close(main, 1));
  }
  return hits.slice(0, limit).map(([i]) => i);
}

/** Directors, creators and writers behind at least two titles you liked, whom you neither follow nor avoid. */
export function suggestedPeople(d: FilmData, feedback: Record<string, Feedback>, following: Record<string, 1 | -1>, limit = 9): number[] {
  const score = new Map<number, { liked: number; sum: number }>();
  d.films.forEach((f, row) => {
    const a = feedback[d.entities[row].key];
    const v = a ? ACTION_VALUE[a.action] : null;
    if (v == null || !v) return;
    for (const i of new Set([...(f.dir ?? []), ...(f.cre ?? []), ...(f.wri ?? [])])) {
      const s = score.get(i) ?? { liked: 0, sum: 0 };
      score.set(i, { liked: s.liked + (v > 0 ? 1 : 0), sum: s.sum + v });
    }
  });
  return [...score].filter(([i, s]) => d.people[i] && s.liked >= 2 && s.sum > 0 && !following[d.people[i]]).sort((a, b) => b[1].sum - a[1].sum).slice(0, limit).map(([i]) => i);
}

/** What someone mostly does in the catalogue. */
export function mainRole(career: { roles: Role[] }[]): Role {
  const count = (r: Role) => career.filter((c) => c.roles.includes(r)).length;
  const made = count("Director") + count("Creator");
  if (made && made >= count("Actor") / 3) {
    // someone who writes far more than they direct is a writer first
    const first: Role = count("Director") >= count("Creator") ? "Director" : "Creator";
    return count("Writer") > 2 * count(first) ? "Writer" : first;
  }
  return (["Actor", "Writer", "Music"] as Role[]).reduce((a, b) => (count(b) > count(a) ? b : a));
}

/** Everyone credited on a title: [TMDB id, name, character or jobs, photo]. */
export type Credit = [number, string, string, string | null];
export interface Credits { cast: Credit[]; crew: Credit[] }

/** Jobs in the order a poster credits them (the labels CREW_JOBS gives in the pipeline). */
const JOB_ORDER = ["Director", "Creator", "Writer", "Story", "Original work", "Producer", "Executive producer", "Cinematography", "Music", "Songs", "Editing",
  "Production design", "Art direction", "Set decoration", "Costumes", "Make-up", "Hair", "Casting", "Sound", "Visual effects", "Special effects", "Stunts", "Animation", "Choreography"];
const jobRank = (job: string) => (JOB_ORDER.includes(job) ? JOB_ORDER.indexOf(job) : JOB_ORDER.length);

/** The crew job by job: someone with several jobs is under each of them. */
export function byJob(crew: Credit[]): [job: string, people: Credit[]][] {
  const by = new Map<string, Credit[]>();
  for (const c of crew) for (const j of c[2].split(", ")) by.set(j, [...(by.get(j) ?? []), c]);
  return [...by].sort((a, b) => jobRank(a[0]) - jobRank(b[0]));
}

const creditShards = new Map<number, Promise<Record<string, Credits>>>();

/** The whole cast and crew of a title, or null when the catalogue in use doesn't have it. */
export async function fullCredits(id: number): Promise<Credits | null> {
  const shards = (await manifest()).domains.films?.credit_shards;
  if (!shards) return null;
  const n = id % shards;
  if (!creditShards.has(n)) {
    creditShards.set(n, json<Record<string, Credits>>(`/data/films/credits/${n}.json`).catch(() => {
      creditShards.delete(n); // offline: ask again next time
      return {};
    }));
  }
  return (await creditShards.get(n)!)[String(id)] ?? null;
}

export interface Bio {
  qid: string;
  description?: string;
  born?: string;
  died?: string;
  birthplace?: string;
  image?: string;
  wikipedia?: string;
  summary?: string;
}

/** Wikidata person (by Wikidata id, else TMDB person id P4985) + the Wikipedia summary in the interface language. */
export async function personBio(m: PersonMeta, name?: string): Promise<Bio | null> {
  const lang = currentLang();
  // by id, else by exact name among people who have a TMDB person id (so: film people, not namesakes)
  const label = name ? JSON.stringify(name) : null;
  const who = m.wd ? `BIND(wd:${m.wd} AS ?p)` : m.tm ? `?p wdt:P4985 "${m.tm}" .` : label
    ? `SERVICE wikibase:mwapi { bd:serviceParam wikibase:endpoint "www.wikidata.org"; wikibase:api "EntitySearch"; mwapi:search ${label}; mwapi:language "en".
         ?p wikibase:apiOutputItem mwapi:item. ?ord wikibase:apiOrdinal true. }
       ?p wdt:P4985 ?anyTmdb .`
    : null;
  if (!who) return null;
  const rows = await sparql(`SELECT ?p ?pDescription ?born ?died ?placeLabel ?img ?article WHERE {
    ${who}
    OPTIONAL { ?p wdt:P569 ?born } OPTIONAL { ?p wdt:P570 ?died } OPTIONAL { ?p wdt:P19 ?place } OPTIONAL { ?p wdt:P18 ?img }
    OPTIONAL { ?article schema:about ?p ; schema:isPartOf <https://${lang}.wikipedia.org/> }
    SERVICE wikibase:label { bd:serviceParam wikibase:language "${lang},en". }
  } ${label && !m.wd && !m.tm ? "ORDER BY ?ord" : ""} LIMIT 1`, 25_000);
  const r = rows[0];
  if (!r?.p) return null;
  const bio: Bio = {
    qid: r.p.value.split("/").pop()!,
    description: r.pDescription?.value,
    born: r.born?.value?.slice(0, 10),
    died: r.died?.value?.slice(0, 10),
    birthplace: r.placeLabel?.value,
    image: r.img?.value ? `${r.img.value.replace("http://", "https://")}?width=400` : undefined,
    wikipedia: r.article?.value,
  };
  if (bio.wikipedia) {
    const t = bio.wikipedia.split("/wiki/")[1];
    const s = await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${t}`, { signal: AbortSignal.timeout(15_000) })
      .then((x) => (x.ok ? x.json() : null)).catch(() => null);
    bio.summary = s?.extract;
  }
  return bio;
}

export interface Work { qid: string; title: string; year?: number; role: "Actor" | "Director" | "Writer" | "Music"; tmdb?: number; tv: boolean }

/** The whole career as Wikidata records it: films and series as cast member, director, screenwriter, composer. */
export async function wikidataCareer(qid: string): Promise<Work[]> {
  const lang = currentLang();
  const rows = await sparql(`SELECT ?w ?wLabel ?role (MIN(?d) AS ?date) (SAMPLE(?tm) AS ?tmdb) (SAMPLE(?tv) AS ?tvid) WHERE {
    VALUES (?prop ?role) { (wdt:P161 "Actor") (wdt:P57 "Director") (wdt:P58 "Writer") (wdt:P86 "Music") }
    ?w ?prop wd:${qid} .
    OPTIONAL { ?w wdt:P577 ?d } OPTIONAL { ?w wdt:P4947 ?tm } OPTIONAL { ?w wdt:P4983 ?tv }
    SERVICE wikibase:label { bd:serviceParam wikibase:language "${lang},en". }
  } GROUP BY ?w ?wLabel ?role LIMIT 600`, 40_000);
  return rows.filter((r) => r.w && r.wLabel && !/^Q\d+$/.test(r.wLabel.value)).map((r) => ({
    qid: r.w!.value.split("/").pop()!,
    title: r.wLabel!.value,
    year: r.date?.value ? Number(r.date.value.slice(0, 4)) : undefined,
    role: r.role!.value as Work["role"],
    tmdb: r.tmdb?.value ? Number(r.tmdb.value) : r.tvid?.value ? Number(r.tvid.value) : undefined,
    tv: !!r.tvid?.value,
  }));
}

/** Catalogue row of a TMDB id (movie or series). */
const byTmdb = new WeakMap<FilmData, Map<string, number>>();
export function rowOfTmdb(d: FilmData, id: number, tv: boolean): number | undefined {
  if (!byTmdb.has(d)) byTmdb.set(d, new Map(d.films.map((f: Film, i) => [`${f.k}:${f.x?.tm}`, i])));
  return byTmdb.get(d)!.get(`${tv ? "tv" : "movie"}:${id}`);
}

/**
 * Person page link. The index is only for speed, the name survives a catalogue rebuild (indexes change).
 * `from`: the title the link sits on, listed on the person's page even when the catalogue only keeps its main cast.
 * `tm`, `img`: TMDB id and photo of someone the catalogue's list doesn't hold (small parts, most of the crew).
 */
export function personHref(idx: number | undefined, name: string, more: { from?: string; tm?: number; img?: string | null } = {}): string {
  const q = new URLSearchParams({ n: name });
  if (idx != null) q.set("p", String(idx));
  if (more.from) q.set("f", more.from);
  if (more.tm && idx == null) q.set("tm", String(more.tm));
  if (more.img && idx == null) q.set("i", more.img);
  return `/person/?${q}`;
}
