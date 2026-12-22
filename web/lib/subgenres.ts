/** Sub-genres of films and series, tagged by the weekly build (backend/cinegraph/config/subgenres.yaml). */
import type { FilmData } from "./data";
import type { Film } from "./types";

/** A predicate for "has any of these sub-genres", or undefined when nothing is asked (or the catalogue has none). */
export function subGenreTest(d: Pick<FilmData, "subgenres"> | undefined, ids: string[] | undefined): ((f: Film) => boolean) | undefined {
  if (!ids?.length || !d?.subgenres.length) return undefined;
  const wanted = new Set(ids.map((id) => d.subgenres.findIndex((s) => s.id === id)).filter((i) => i >= 0));
  return (f) => (f.sg ?? []).some((i) => wanted.has(i));
}

/** Titles per sub-genre, over the whole catalogue or within one genre. */
export function subGenreCounts(d: FilmData, genre?: string): number[] {
  const out = new Array<number>(d.subgenres.length).fill(0);
  for (const f of d.films) if (!genre || f.g?.includes(genre)) for (const i of f.sg ?? []) out[i]++;
  return out;
}

const FAMILY_OF_GENRE: Record<string, string> = {
  Thriller: "Thriller & crime", Crime: "Thriller & crime", Mystery: "Thriller & crime", "Science Fiction": "Science fiction",
  "Sci-Fi & Fantasy": "Science fiction", Horror: "Horror", Comedy: "Comedy", Drama: "Drama", Action: "Action & adventure",
  Adventure: "Action & adventure", "Action & Adventure": "Action & adventure", War: "Action & adventure", Western: "Action & adventure",
  Fantasy: "Fantasy", Romance: "Romance", History: "True stories & history", "War & Politics": "True stories & history",
  Animation: "Animation", Documentary: "Documentary",
};
export const matchingFamily = (genre?: string | null): string | null => (genre ? FAMILY_OF_GENRE[genre] ?? null : null);
