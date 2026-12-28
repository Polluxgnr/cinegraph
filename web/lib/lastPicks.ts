/** Films Home as you last saw it, kept on this device: shown at once next time, while the catalogue loads behind it. */
import type { Rec } from "./engine/recommend";
import { getProfiles, getState } from "./store";

/** A pick as cards show it, without the engine's working. */
export type Pick = Omit<Rec, "scored">;
interface Kept { profile: string; lang: string; cal: number; recs: Pick[] }
const KEY = "cinegraph:picks";
const COUNT = 12;

export function keepPicks(recs: Rec[], cal: number, lang: string): void {
  const kept: Kept = {
    profile: getProfiles().active, lang, cal,
    recs: recs.slice(0, COUNT).map(({ entity: e, p, stars, why, explore }) => ({ entity: e, p, stars, why, explore })),
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    /* private mode or full: the next visit waits for the catalogue */
  }
}

export function forgetPicks(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* private mode */
  }
}

/** The last picks of the person using the app now, without what they answered since. */
export function lastPicks(lang: string): { cal: number; recs: Pick[] } | null {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "null") as Kept | null;
    if (!kept || kept.profile !== getProfiles().active || kept.lang !== lang) return null;
    const { feedback } = getState();
    const recs = kept.recs.filter((r) => r.entity?.film && !feedback[r.entity.key]);
    return recs.length ? { cal: kept.cal, recs } : null;
  } catch {
    return null; // written by another version, or private mode
  }
}

/** The opening pick stays the one already on screen, as long as it is still among the best. */
export function sameLead<R extends Pick>(recs: R[], shown?: Pick): R[] {
  const at = shown ? recs.findIndex((r) => r.entity.key === shown.entity.key) : -1;
  return at > 0 ? [recs[at], ...recs.slice(0, at), ...recs.slice(at + 1)] : recs;
}
