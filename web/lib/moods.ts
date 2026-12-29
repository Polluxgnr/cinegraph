/** "I want something tense": the moods of Tonight and of a described search. */
import type { Entity } from "./types";

export const MOODS: Record<string, { label: string; genres: string[]; keywords: string[] }> = {
  tense: { label: "Tense", genres: ["Thriller", "Crime", "War", "Mystery", "Action & Adventure"], keywords: ["suspense", "conspiracy", "heist", "spy", "survival", "serial killer", "investigation", "hostage"] },
  laugh: { label: "Laugh", genres: ["Comedy"], keywords: ["dark comedy", "black comedy", "satire", "parody", "absurd", "mockumentary"] },
  mind: { label: "Mind-bending", genres: ["Science Fiction", "Mystery", "Sci-Fi & Fantasy"], keywords: ["time travel", "twist ending", "plot twist", "nonlinear timeline", "dream", "parallel universe", "simulation", "psychological", "thought-provoking"] },
  horror: { label: "Horror", genres: ["Horror"], keywords: ["supernatural", "haunted house", "ghost", "slasher"] },
  epic: { label: "Epic", genres: ["War", "History", "Adventure", "Fantasy", "Western"], keywords: ["epic", "battle", "empire", "saga", "space opera", "quest"] },
};

export function moodMatch(e: Entity, mood: string): number {
  const m = MOODS[mood];
  const f = e.film;
  if (!m || !f) return 0;
  const g = (f.g ?? []).some((x) => m.genres.includes(x));
  const k = (f.kw ?? []).filter((x) => m.keywords.includes(x.toLowerCase())).length;
  if ((mood === "laugh" || mood === "horror") && !g) return 0;
  return (g ? 0.6 : 0) + Math.min(k, 3) * 0.2;
}
