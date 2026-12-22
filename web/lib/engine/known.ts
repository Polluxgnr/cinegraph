/**
 * "Will you know this title?" for the swipe deck. A card you've never heard of teaches nothing about your taste:
 * 57% of the owner's film swipes were "No idea". Films use three signals, measured by replaying real answers in order
 * (scripts and numbers in docs/AUDIT.md):
 *   - how many people rated it (log10 of TMDB votes): AUC 0.757 alone;
 *   - how close it is, for people who watch the same things, to the titles you have seen, and to those you'd never
 *     heard of: 0.78 with it (0.82 once 120 answers are in).
 * The scale then follows you: if you know more (or fewer) titles than expected, every probability moves with it.
 * Other spaces have no such data and use the popularity percentile.
 */
import { isFilmData, type DomainData, type FilmData } from "../data";
import { isDone, type State } from "../store";
import { sigmoid } from "./linalg";
import { foldInCF } from "./profile";
import { catalogueScores, squash } from "./score";

const cache = new WeakMap<DomainData, Float32Array>();

/** Percentile (0..1) of the title's vote count within the catalogue; other spaces fall back to popularity. */
export function votesPct(d: DomainData, row: number): number {
  let c = cache.get(d);
  if (!c) {
    const n = d.entities.length;
    const val = (i: number) => d.entities[i].film?.vc ?? d.entities[i].pop;
    const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => val(a) - val(b));
    c = new Float32Array(n);
    idx.forEach((r, k) => (c![r] = n > 1 ? k / (n - 1) : 0.5));
    cache.set(d, c);
  }
  return c[row];
}

export const isSeen = (a?: string) => isDone(a) || a === "watching";

/** Every seen title counts the same here, liked or not: the question is what you come across, not what you enjoy. */
const WEIGHT = 0.35;

const probs = new WeakMap<State, WeakMap<FilmData, Float32Array>>();
/** P(you know it) for every title of the catalogue; kept per memory state, like the ranking context. */
export function knownScores(d: FilmData, s: State): Float32Array {
  const hit = probs.get(s)?.get(d);
  if (hit) return hit;
  const seen: { row: number; w: number }[] = [];
  const unheard: { row: number; w: number }[] = [];
  const told: { row: number; seen: boolean; at: number }[] = [];
  for (const fb of Object.values(s.feedback)) {
    const row = fb.domain === d.name ? d.index.get(fb.key) : undefined;
    if (row == null) continue;
    if (isSeen(fb.action)) seen.push({ row, w: WEIGHT });
    else if (fb.action === "unknown") unheard.push({ row, w: WEIGHT });
    else continue;
    // titles you ticked yourself in the library say nothing about how the deck guesses
    if (fb.source !== "library") told.push({ row, seen: isSeen(fb.action), at: fb.at });
  }
  const near = catalogueScores(d, foldInCF(d, seen));
  const far = catalogueScores(d, foldInCF(d, unheard));
  const z = new Float32Array(d.films.length);
  for (let i = 0; i < z.length; i++) {
    const r = d.cfIndex.get(d.films[i].id);
    const v = Math.log10(1 + (d.films[i].vc ?? 0)) + (r == null ? 0 : 0.4 * squash(near?.[r]) - 0.2 * squash(far?.[r]));
    z[i] = 1.86 * v - 8.13;
  }
  // one Newton step on the intercept over your last answers, held back by a prior worth ~3 of them
  let miss = 0;
  let info = 0.75;
  for (const a of told.sort((x, y) => y.at - x.at).slice(0, 80)) {
    const p = sigmoid(z[a.row]);
    miss += (a.seen ? 1 : 0) - p;
    info += p * (1 - p);
  }
  const shift = Math.max(-1.5, Math.min(1.5, miss / info));
  const out = z.map((v) => sigmoid(v + shift));
  if (!probs.has(s)) probs.set(s, new WeakMap());
  probs.get(s)!.set(d, out);
  return out;
}

/** The guess for one title of any space, given how often you've lately answered "not seen". */
export function pKnown(d: DomainData, s: State, unknownRate: number): (row: number) => number {
  if (isFilmData(d) && d.films.some((f) => f.vc)) {
    const p = knownScores(d, s);
    return (row) => p[row];
  }
  const shift = 0.35 + 0.45 * unknownRate;
  const steep = 5 + 8 * unknownRate;
  return (row) => sigmoid(steep * (votesPct(d, row) - shift));
}
