/** Your library: every film and series you've seen, with your verdict. Pure helpers behind the Library tab. */
import type { FilmData } from "./data";
import { knownScores } from "./engine/known";
import { isDone, type Feedback, type State } from "./store";
import { normTitle } from "./text";
import type { Collection, Entity } from "./types";

/** One tap each, from best to worst, on a title you've seen. */
export const VERDICTS = [["loved", "♥", "Loved it"], ["liked", "👍", "Liked it"], ["ok", "😐", "It was ok"], ["disliked", "👎", "Not my thing"]] as const;

export interface Owned { e: Entity; fb: Feedback }

const iso = (at: number) => new Date(at).toISOString().slice(0, 10);

export function owned(d: FilmData, s: Pick<State, "feedback">): Owned[] {
  const out: Owned[] = [];
  for (const fb of Object.values(s.feedback)) {
    const row = fb.domain === "films" && isDone(fb.action) ? d.index.get(fb.key) : undefined;
    if (row != null) out.push({ e: d.entities[row], fb });
  }
  return out;
}

const STARS: Partial<Record<Feedback["action"], number>> = { fav: 5, loved: 4.5, liked: 4, ok: 3, dropped: 2, disliked: 1.5 };
/** Your rating out of 5: the stars you gave, else what your answer amounts to; nothing for a title you only ticked. */
export const myStars = (fb: Feedback): number | undefined => fb.rating ?? STARS[fb.action];

export type LibrarySort = "added" | "mine" | "year" | "title";
export function sortOwned(xs: Owned[], by: LibrarySort): Owned[] {
  const cmp: Record<LibrarySort, (a: Owned, b: Owned) => number> = {
    added: (a, b) => b.fb.at - a.fb.at,
    mine: (a, b) => (myStars(b.fb) ?? 0) - (myStars(a.fb) ?? 0) || b.fb.at - a.fb.at,
    year: (a, b) => (b.e.film?.y ?? 0) - (a.e.film?.y ?? 0),
    title: (a, b) => a.e.title.localeCompare(b.e.title),
  };
  return [...xs].sort(cmp[by]);
}

export function libraryStats(xs: Owned[]) {
  const films = xs.filter((x) => x.e.film?.k !== "tv");
  return {
    films: films.length,
    series: xs.length - films.length,
    hours: Math.round(films.reduce((a, x) => a + (x.e.film?.rt ?? 0), 0) / 60),
    unrated: xs.filter((x) => myStars(x.fb) == null).length,
  };
}

const cell = (v: string | number | undefined) => {
  // a leading = + - @ would run as a formula in a spreadsheet
  const s = String(v ?? "").replace(/^[=+\-@\t]/, "'$&");
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
/** CSV with the column names Letterboxd's importer reads (tmdbID, Title, Year, Rating, WatchedDate); opens in any spreadsheet. */
export function libraryCsv(xs: Owned[], notes: State["notes"] = {}): string {
  const rows = xs.map(({ e, fb }) => [e.film?.x?.tm, e.title, e.film?.y, e.film?.k === "tv" ? "series" : "film", fb.action === "seen" ? undefined : myStars(fb),
    // ticked in bulk: the day you ticked it isn't the day you watched it
    fb.source === "library" ? undefined : iso(fb.at), notes[fb.key]?.text]);
  return [["tmdbID", "Title", "Year", "Type", "Rating", "WatchedDate", "Review"], ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
}

/** A title that isn't out yet can't have been seen. */
export const isOut = (e: Entity, today = iso(Date.now())) => (e.film?.d ? e.film.d.slice(0, 10) <= today : !!e.film?.y && e.film.y <= Number(today.slice(0, 4)));

/** Titles you have most likely seen but haven't told the app about, most likely first. */
export function likelySeen(d: FilmData, s: State, accept: (e: Entity) => boolean = () => true): Entity[] {
  const p = knownScores(d, s);
  const rows: number[] = [];
  const today = iso(Date.now());
  d.entities.forEach((e, i) => {
    if (!s.feedback[e.key] && isOut(e, today) && accept(e)) rows.push(i);
  });
  return rows.sort((a, b) => p[b] - p[a]).map((i) => d.entities[i]);
}

/** Titles whose name, director or main cast holds every word, the ones you most likely know first (seen ones too). */
export function matchTitles(d: FilmData, s: State, q: string, limit: number): Entity[] {
  const words = normTitle(q).split(" ").filter(Boolean);
  if (!words.length) return [];
  const p = knownScores(d, s);
  const names = (e: Entity) => [...(e.film?.dir ?? []), ...(e.film?.cre ?? []), ...(e.film?.cast ?? []).slice(0, 6)].map((i) => d.people[i]).join(" ");
  const hits: [number, number][] = [];
  d.entities.forEach((e, i) => {
    const title = normTitle(`${e.title} ${e.film?.t ?? ""} ${e.film?.tf ?? ""} ${e.film?.ot ?? ""}`);
    // a word of the title counts more than a name in the cast
    if (words.every((w) => title.includes(w))) hits.push([i, 1 + p[i]]);
    else if (words.every((w) => title.includes(w) || normTitle(names(e)).includes(w))) hits.push([i, p[i]]);
  });
  return hits.sort((a, b) => b[1] - a[1]).slice(0, limit).map(([i]) => d.entities[i]);
}

/** Seen but never rated: `first` (what you've just ticked) before the older ones. */
export function unrated(d: FilmData, s: Pick<State, "feedback">, first: string[] = []): string[] {
  const open = Object.values(s.feedback).filter((f) => f.domain === "films" && f.action === "seen" && f.rating == null && d.index.has(f.key));
  const now = new Set(first);
  return [...open.filter((f) => now.has(f.key)), ...open.filter((f) => !now.has(f.key)).sort((a, b) => b.at - a.at)].map((f) => f.key);
}

export type SagaState = "all" | "started" | "todo" | "done";
export interface SagaRow { c: Collection; items: Entity[]; seen: number; out: number }

/** Sagas you've started first (closest to complete), then the ones you're most likely to know. */
export function sagaRows(d: FilmData, s: State, state: SagaState = "all", q = ""): SagaRow[] {
  const p = knownScores(d, s);
  const words = q.trim().toLowerCase();
  const today = iso(Date.now());
  const rows = d.collections.flatMap((c) => {
    const at = c.items.map((id) => d.index.get(`films:${id}`)).filter((i): i is number => i != null);
    const items = at.map((i) => d.entities[i]);
    if (words && !c.name.toLowerCase().includes(words) && !items.some((e) => e.title.toLowerCase().includes(words))) return [];
    const released = items.filter((e) => isOut(e, today));
    const seen = items.filter((e) => isDone(s.feedback[e.key]?.action)).length;
    const done = seen > 0 && seen >= released.length;
    if ((state === "started" && (!seen || done)) || (state === "todo" && seen) || (state === "done" && !done)) return [];
    return [{ c, items, seen, out: released.length, done, p: at.reduce((a, i) => Math.max(a, p[i]), 0) }];
  });
  const rank = (r: (typeof rows)[number]) => (r.done ? 0 : r.seen ? 2 + r.seen / r.out : 1 + r.p * 0.9);
  return rows.sort((a, b) => rank(b) - rank(a));
}
